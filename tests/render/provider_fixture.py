from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
emails = []
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self):
        self.send_response(200); self.send_header('Content-Type','application/json'); self.end_headers()
        reply = {'features':[{'geometry':{'coordinates':[76.2,9.9]},'properties':{'name':'Fort Kochi','city':'Kochi','country':'India'}}]} if self.path.startswith(('/api/','/reverse')) else emails
        self.wfile.write(json.dumps(reply).encode())
    def do_POST(self):
        if self.headers.get('Transfer-Encoding','').lower() == 'chunked':
            chunks=[]
            while True:
                size=int(self.rfile.readline().strip().split(b';')[0],16)
                if size == 0:
                    self.rfile.readline(); break
                chunks.append(self.rfile.read(size)); self.rfile.read(2)
            data=json.loads(b''.join(chunks))
        else:
            data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path == '/email':
            emails.append(data); reply = {'messageId':'test-accepted'}; status=201
        elif self.path.endswith('/geojson'):
            reply={'features':[{'geometry':{'type':'LineString','coordinates':[[76,9],[76.005,9.008],[76.01,9.01]]},'properties':{'summary':{'distance':25000,'duration':2700},'segments':[{'steps':[{'instruction':'Head north'},{'instruction':'Arrive'}]}]}}]}; status=200
        elif 'matrix' in self.path:
            n=len(data['locations']); reply={'distances':[[abs(i-j)*1000 for j in range(n)] for i in range(n)]}; status=200
        else:
            reply={'routes':[{'summary':{'distance':25000,'duration':2700}}]}; status=200
        self.send_response(status); self.send_header('Content-Type','application/json'); self.end_headers()
        self.wfile.write(json.dumps(reply).encode())
ThreadingHTTPServer(('0.0.0.0',8080),Handler).serve_forever()

