#!/usr/bin/env python3
"""Isolated real-image persistence, broker recovery and TLS gateway smoke test.
Uses test credentials and local fixtures only. All containers are removed.
"""
import argparse
import base64
import datetime as dt
import hashlib
import http.client
import json
from pathlib import Path
import subprocess
import tempfile
import time
import urllib.request
import uuid
from smoke import docker, request, ROOT

FIXTURE = r'''
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import datetime as dt
import json
emails=[]
grant='7eab6c55-eac7-4e27-b488-1f40b3cb0925'
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_GET(self):
  if self.path.endswith('/group-sharing/'+grant):
   self.send_response(204);self.end_headers();return
  if self.path=='/emails':value=emails
  elif self.path.endswith('/group-sharing/senders'):
   value=[{'user_id':'rider','grant_id':grant,'expires_at':(dt.datetime.now(dt.timezone.utc)+dt.timedelta(hours=1)).isoformat()}]
  elif self.path.endswith('/membership'):value={'member':self.headers.get('Authorization','').endswith('forbidden')==False,'status':'ACCEPTED'}
  elif self.path.endswith('/participants'):value=[{'user_id':'rider','status':'ACCEPTED'}]
  else:value={'id':'ride-one','creator_id':'rider','title':'Test ride','created_at':'2026-10-14T00:00:00Z'}
  self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(json.dumps(value).encode())
 def do_POST(self):
  data=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
  emails.append(data)
  self.send_response(201);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(b'{"messageId":"fixture"}')
ThreadingHTTPServer(('0.0.0.0',8080),Handler).serve_forever()
'''
def fixture_identity():
 def enc(data):return base64.urlsafe_b64encode(data).rstrip(b'=').decode()
 with tempfile.TemporaryDirectory(prefix='rs-fixture-identity-') as directory:
  key=Path(directory)/'private.pem'
  subprocess.run(['openssl','genpkey','-algorithm','RSA','-pkeyopt','rsa_keygen_bits:2048','-out',str(key)],check=True,capture_output=True)
  public=subprocess.check_output(['openssl','pkey','-in',str(key),'-pubout','-outform','DER'])
  header={'alg':'RS256','typ':'JWT','kid':enc(hashlib.sha256(public).digest())}
  claims={'sub':'rider','exp':int(time.time())+3600}
  payload=enc(json.dumps(header).encode())+'.'+enc(json.dumps(claims).encode())
  signed=subprocess.run(['openssl','dgst','-sha256','-sign',str(key)],input=payload.encode(),capture_output=True,check=True)
  return base64.b64encode(public).decode(),payload+'.'+enc(signed.stdout)
def verify_chat_summary(gateway, token):
 path='/api/v1/chat/messages?ride_id=ride-one&summary=recent'
 assert request(gateway,path)[0]==401
 for text in ('Meet at Pump A at 6.', 'Correction: Toolbox Café at 7.',
              'Anu, please bring the first-aid kit by 2026-12-01.'):
  status,_=request(gateway,'/api/v1/chat/messages',{'ride_id':'ride-one','content':text},token,
                   headers={'Idempotency-Key':str(uuid.uuid4())})
  assert status==201
 status,summary=request(gateway,path,token=token)
 # The earlier restart-probe message is ambiguous. The concrete plan and task retain their evidence.
 assert status==200, f'chat summary returned HTTP {status}'
 assert (summary['verification'],summary['message_count'])==('NEEDS_REVIEW',4)
 correction=next(item for item in summary['highlights'] if item['category']=='correction')
 assert correction['text']=='Correction: Toolbox Café at 7.'
 assert len(correction['source_ids'])==2
 sources={item['id']:item['text'] for item in summary['sources']}
 assert [sources[i] for i in correction['source_ids']]==['Meet at Pump A at 6.',correction['text']]
 task=next(item for item in summary['tasks'] if item['owner']=='Anu')
 assert task['deadline']=='2026-12-01' and task['task']=='bring the first-aid kit'
 status,refresh=request(gateway,path+'&known_snapshot='+summary['snapshot_id'],token=token)
 assert status==200 and refresh['unchanged'] is True
 status,unread=request(gateway,'/api/v1/chat/messages?ride_id=ride-one&summary=unread',token=token)
 assert status==200 and unread['message_count']==0
 print('PASS: packaged chat model, corrected meeting point, attributed sources, task deadline and unchanged snapshot',flush=True)

def main():
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--skip-build',action='store_true');args=parser.parse_args()
 if not args.skip_build:
  for service,name in [('chat-service','chat'),('gps-service','gps'),('websocket-service','realtime'),('notification-service','notifications')]:
   subprocess.run(['docker','build','--network','host','-t',f'ridersync-render-{name}:test','-f',str(ROOT/'services'/service/'Dockerfile'),str(ROOT)],check=True)
  subprocess.run(['docker','build','--network','host','-t','ridersync-render-gateway:test',str(ROOT/'gateway')],check=True)
 prefix='rs-realtime-test-'+uuid.uuid4().hex[:8];containers=[];docker('network','create',prefix)
 def start(name,image,env=None,command=(),extra=(),limited=False):
  memory='768m' if name=='kafka' else '512m'
  name=prefix+'-'+name
  values=['run','-d','--name',name,'--network',prefix,'-p','127.0.0.1::8080',
          '--memory',memory,'--memory-swap',memory,'--cpus','0.5' if limited else '0.75']
  for key,value in (env or {}).items():values+=['-e',f'{key}={value}']
  docker(*values,*extra,image,*command);containers.append(name);return 'http://127.0.0.1:'+docker('port',name,'8080/tcp').split(':')[-1]
 def base(name):return 'http://127.0.0.1:'+docker('port',prefix+'-'+name,'8080/tcp').split(':')[-1]
 def healthy(url,path='/health',timeout=90):
  deadline=time.monotonic()+timeout
  while time.monotonic()<deadline:
   try:
    if request(url,path)[0]==200:return
   except Exception:pass
   time.sleep(1)
  raise AssertionError('Never healthy: '+url+path)
 def publish(topic,value):
  subprocess.run(['docker','exec','-i',prefix+'-kafka','kafka-console-producer','--bootstrap-server',prefix+'-kafka:9092','--topic',topic],input=json.dumps(value)+'\n',text=True,check=True,capture_output=True,timeout=30)
 try:
  start('db','postgres:15-alpine',{'POSTGRES_USER':'test','POSTGRES_PASSWORD':'test','POSTGRES_DB':'test'})
  start('redis','redis:7-alpine')
  start('kafka','confluentinc/cp-kafka:7.4.0',{
   'KAFKA_HEAP_OPTS':'-Xms128m -Xmx256m',
   'KAFKA_NODE_ID':'1','KAFKA_BROKER_ID':'1','KAFKA_PROCESS_ROLES':'broker,controller','KAFKA_LISTENER_SECURITY_PROTOCOL_MAP':'CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT',
   'KAFKA_LISTENERS':'PLAINTEXT://0.0.0.0:9092,CONTROLLER://0.0.0.0:9093','KAFKA_ADVERTISED_LISTENERS':f'PLAINTEXT://{prefix}-kafka:9092',
   'KAFKA_CONTROLLER_LISTENER_NAMES':'CONTROLLER','KAFKA_CONTROLLER_QUORUM_VOTERS':f'1@{prefix}-kafka:9093','KAFKA_INTER_BROKER_LISTENER_NAME':'PLAINTEXT',
   'KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR':'1','KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS':'0','CLUSTER_ID':'ciMkDYQFQYCbPAhaWnARAA'})
  fixture=start('fixture','python:3.11-alpine',command=('python','-u','-c',FIXTURE));healthy(fixture)
  for _ in range(60):
   try:docker('exec',prefix+'-db','pg_isready','-h','127.0.0.1','-U','test','-d','test');break
   except subprocess.CalledProcessError:time.sleep(1)
  else:raise RuntimeError('PostgreSQL did not accept TCP connections')
  for _ in range(60):
   try:docker('exec',prefix+'-kafka','kafka-topics','--bootstrap-server',prefix+'-kafka:9092','--list');break
   except subprocess.CalledProcessError:time.sleep(1)
  for topic in ['ride-telemetry','otp.requested','password.reset.requested','security.login','notification.dlq']:
   docker('exec',prefix+'-kafka','kafka-topics','--bootstrap-server',prefix+'-kafka:9092','--create','--if-not-exists','--topic',topic,'--partitions','1','--replication-factor','1')
  public_key,auth=fixture_identity()
  common={'PORT':'8080','JWT_VERIFICATION_KEYS':public_key,'CORS_ORIGINS':'https://frontend.example','RIDE_SERVICE_URL':f'http://{prefix}-fixture:8080','REDIS_URL':f'redis://{prefix}-redis:6379','KAFKA_BOOTSTRAP_SERVERS':prefix+'-kafka:9092'}
  chat=start('chat','ridersync-render-chat:test',{**common,'DB_URL':f'postgres://test:test@{prefix}-db:5432/test?sslmode=disable'},limited=True)
  gps=start('gps','ridersync-render-gps:test',common,limited=True)
  realtime=start('realtime','ridersync-render-realtime:test',common,limited=True)
  notifications=start('notifications','ridersync-render-notifications:test',{**common,'BREVO_API_KEY':'fixture','EMAIL_FROM':'test@example.com','EMAIL_API_URL':f'http://{prefix}-fixture:8080/email'},limited=True)
  for url in [chat,gps,realtime]:healthy(url,'/health/ready')
  healthy(notifications)
  body={'ride_id':'ride-one','content':'survives a restart'};headers={'Idempotency-Key':'client-message-1'}
  status,first=request(chat,'/api/v1/chat/messages',body,auth,headers=headers);assert status==201,(status,first)
  status,retry=request(chat,'/api/v1/chat/messages',body,auth,headers=headers);assert status==201 and retry['id']==first['id']
  assert request(chat,'/api/v1/chat/messages',{**body,'content':'conflicting retry'},auth,headers=headers)[0]==409
  docker('restart',prefix+'-chat');chat=base('chat');healthy(chat,'/health/ready')
  status,history=request(chat,'/api/v1/chat/messages?ride_id=ride-one',token=auth);assert status==200 and history['count']==1 and history['messages'][0]['id']==first['id']
  print('PASS: chat persistence, restart, deduplication and conflicting retry',flush=True)
  assert request(gps,'/api/v1/gps/ride/ride-one')[0]==401
  clock_status,clock=request(realtime,'/api/v1/ws/clock')
  assert clock_status==200 and abs((dt.datetime.fromisoformat(clock['server_time'].replace('Z','+00:00'))-dt.datetime.now(dt.timezone.utc)).total_seconds())<5
  loc={'ride_id':'ride-one','user_id':'rider','latitude':12.9,'longitude':77.6,'timestamp':clock['server_time']}
  assert request(realtime,'/api/v1/ws/broadcast',loc,auth)[0]==403
  grant_headers={'X-Ride-Sharing-Grant':'7eab6c55-eac7-4e27-b488-1f40b3cb0925'}
  status,result=request(realtime,'/api/v1/ws/broadcast',loc,auth,headers=grant_headers);assert status==200,(status,result)
  for _ in range(30):
   status,positions=request(gps,'/api/v1/gps/ride/ride-one',token=auth)
   if status==200 and positions['count']==1:break
   time.sleep(1)
  else:raise AssertionError('Kafka telemetry did not reach GPS')
  docker('restart',prefix+'-gps');gps=base('gps');healthy(gps,'/health/ready')
  assert request(gps,'/api/v1/gps/ride/ride-one',token=auth)[1]['count']==1
  docker('restart',prefix+'-realtime');realtime=base('realtime');healthy(realtime,'/health/ready')
  assert len(request(realtime,'/api/v1/ws/locations?ride_id=ride-one',token=auth)[1])==1
  print('PASS: authenticated telemetry, Kafka delivery, GPS and realtime recovery',flush=True)
  docker('stop',prefix+'-notifications')
  publish('otp.requested',{'email':'rider@example.com','otp':'123456'})
  assert request(fixture,'/emails')[1]==[]
  docker('start',prefix+'-notifications')
  for _ in range(40):
   emails=request(fixture,'/emails')[1]
   if emails:break
   time.sleep(1)
  else:raise AssertionError('Notification backlog not delivered')
  assert '123456' in emails[0]['textContent']
  publish('security.login',{'email':'rider@example.com','device':'Test phone','time':'2026-10-19T00:00:00Z'})
  for _ in range(40):
   emails=request(fixture,'/emails')[1]
   if any(e.get('subject')=='New sign-in to RiderSync' for e in emails):break
   time.sleep(1)
  else:raise AssertionError('Login alert not delivered')
  print('PASS: notification backlog and login alert delivered after worker restart through HTTPS-provider adapter (local HTTP fixture)',flush=True)
  # Real gateway verifies a local CA and routes to an HTTPS upstream. The shim
  # represents Render's TLS edge and forwards to the service containers.
  with tempfile.TemporaryDirectory(prefix='rs-gateway-') as temporary:
   directory=Path(temporary)
   subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-keyout',str(directory/'key.pem'),'-out',str(directory/'cert.pem'),'-days','1','-subj',f'/CN={prefix}-edge','-addext',f'subjectAltName=DNS:{prefix}-edge'],check=True,capture_output=True)
   conf=f'''events {{}} http {{ server {{ listen 8443 ssl; ssl_certificate /tls/cert.pem; ssl_certificate_key /tls/key.pem;
location = /api/v1/rides {{ default_type application/json; return 200 '{{"upstream":true}}'; }}
location /api/v1/chat {{ proxy_pass http://{prefix}-chat:8080; }}
location /api/v1/gps {{ proxy_pass http://{prefix}-gps:8080; }}
location /api/v1/ws {{ proxy_pass http://{prefix}-realtime:8080; proxy_http_version 1.1; proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection upgrade; }}
location /ws/tracking {{ proxy_pass http://{prefix}-realtime:8080; proxy_buffering off; }}
location / {{ proxy_pass http://{prefix}-fixture:8080; }}
}} }}'''
   (directory/'nginx.conf').write_text(conf)
   start('edge','nginx:1.28-alpine',extra=('-v',f'{directory}:/tls:ro','-v',f'{directory}/nginx.conf:/etc/nginx/nginx.conf:ro'))
   origin=f'https://{prefix}-edge:8443'
   gateway=start('gateway','ridersync-render-gateway:test',{'PORT':'8080','CORS_ORIGINS':'https://frontend.example',**{key:origin for key in ['AUTH_URL','RIDE_URL','RENTAL_URL','EVENT_URL','GPS_URL','REALTIME_URL','CHAT_URL']}},extra=('-v',f'{directory}/cert.pem:/etc/ssl/certs/ca-certificates.crt:ro',
     '-v', str(ROOT/'gateway/release/hold-publication.map')+':/etc/nginx/ridersync-release/hold-publication.map:ro'),limited=True)
   healthy(gateway)
   # During a downgrade the legacy client can still publish, but neither form
   # of keyed retry may reach a backend that would silently ignore the key.
   assert request(gateway,'/api/v1/rides',{},auth,headers={'Idempotency-Key':str(uuid.uuid4())})[0]==503
   assert request(gateway,'/api/v1/rides?draft_request_id='+str(uuid.uuid4()),{},auth)[0]==503
   assert request(gateway,'/api/v1/rides',{},auth)==(200,{'upstream':True})
   assert request(gateway,'/api/v1/rides',token=auth)==(200,{'upstream':True})
   assert request(gateway,'/api/v1/chat/messages?ride_id=ride-one',token=auth)[1]['count']==1
   verify_chat_summary(gateway,auth)
   assert request(gateway,'/api/v1/internal/users',token=auth)[0]==404
   assert request(gateway,'/api/v1/chat/messages',method='OPTIONS',headers={'Origin':'https://frontend.example'})[0]==204
   assert request(gateway,'/api/v1/chat/messages',headers={'Origin':'https://evil.example'})[0]==403
   chat_req=urllib.request.Request(gateway+'/api/v1/chat/events?ride_id=ride-one',headers={'Authorization':'Bearer '+auth,'Origin':'https://frontend.example'})
   with urllib.request.urlopen(chat_req,timeout=10) as stream:
    assert stream.headers['Content-Type']=='text/event-stream'
    assert stream.readline().decode().strip()=='event: ready', 'Chat SSE was buffered by a proxy'
   req=urllib.request.Request(gateway+'/ws/tracking?ride_id=ride-one&token='+auth,headers={'Origin':'https://frontend.example'})
   with urllib.request.urlopen(req,timeout=10) as stream:
    assert stream.headers['Content-Type']=='text/event-stream'
    line=stream.readline().decode();assert line.startswith('data: '),line
   conn=http.client.HTTPConnection('127.0.0.1',int(gateway.rsplit(':',1)[1]),timeout=10)
   conn.request('GET','/api/v1/ws/ingest?token='+auth,headers={'Connection':'Upgrade','Upgrade':'websocket','Sec-WebSocket-Version':'13','Sec-WebSocket-Key':base64.b64encode(b'0123456789abcdef').decode(),'Origin':'https://frontend.example'})
   upgraded=conn.getresponse();assert upgraded.status==101,upgraded.status;conn.close()
   marker='private-fixture-'+uuid.uuid4().hex
   request(gateway,'/api/v1/rides/code/'+marker+'?private='+marker,token=auth,headers={'User-Agent':marker,'Referer':'https://frontend.example/'+marker})
   gateway_logs = subprocess.run(['docker','logs',prefix+'-gateway'],check=True,capture_output=True,text=True)
   assert marker not in gateway_logs.stdout+gateway_logs.stderr and auth not in gateway_logs.stdout+gateway_logs.stderr
   print('PASS: gateway upstream TLS verification, chat routing, SSE flush, WebSocket upgrade, CORS and token-safe logs',flush=True)
   print(docker('stats','--no-stream','--format','{{.Name}} {{.MemUsage}}',*[prefix+'-'+n for n in ['chat','gps','realtime','notifications','gateway']]),flush=True)
  print('PASS: realtime deployment smoke suite',flush=True)
 except Exception:
  for name in containers:
   logs=subprocess.run(['docker','logs','--tail','100',name],text=True,capture_output=True)
   Path('/tmp/'+name+'.log').write_text(logs.stdout+logs.stderr)
  raise
 finally:
  for name in reversed(containers):subprocess.run(['docker','rm','-f',name],capture_output=True)
  subprocess.run(['docker','network','rm',prefix],capture_output=True)
if __name__=='__main__':main()
