package com.ridersync.rides;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.ridersync.rides.service.RecapImage;
import com.ridersync.rides.service.RideDraftService;
import com.ridersync.rides.service.RideRecapService;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.zip.CRC32;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class RideRecapPostgresTest {
    private final UUID owner=UUID.randomUUID(),rider=UUID.randomUUID(),offline=UUID.randomUUID(),waiting=UUID.randomUUID();
    private final UUID ride=UUID.randomUUID(),photo=UUID.randomUUID(),oldStop=UUID.randomUUID();
    private final ObjectMapper json=new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);
    private JdbcTemplate db;
    private RideRecapService recaps;
    private RideDraftService drafts;

    @Test
    void consentArrivalsRedactionAndPrivateDraftFollowRealDatabaseTransactions() throws Exception {
        String url=System.getenv("RIDE_RECAP_TEST_JDBC_URL");
        assumeTrue(url!=null && !url.isBlank(),"Provide a dedicated blank PostgreSQL database.");
        var source=new DriverManagerDataSource(url,System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        db=new JdbcTemplate(source);
        var manager=new DataSourceTransactionManager(source);
        manager.setEnforceReadOnly(true);
        var advice=new TransactionInterceptor(manager,new AnnotationTransactionAttributeSource());
        var recapProxy=new ProxyFactory(new RideRecapService(db)); recapProxy.addAdvice(advice);
        recaps=(RideRecapService)recapProxy.getProxy();
        var draftProxy=new ProxyFactory(new RideDraftService(db)); draftProxy.addAdvice(advice);
        drafts=(RideDraftService)draftProxy.getProxy();
        db.execute("CREATE SCHEMA rides_schema");
        db.execute("CREATE SCHEMA auth_schema");
        try {
            schema();
            for(UUID user:List.of(owner,rider,offline,waiting)) db.update("INSERT INTO auth_schema.users VALUES(?,true)",user);
            db.update("""
                    INSERT INTO rides_schema.rides(id,creator_id,title,status,total_distance_km,route_provider,vehicle_profile,approval_policy)
                    VALUES(?,?,'Private home address ride','ACTIVE',80,'graphhopper','adventure','APPROVAL_REQUIRED')
                    """,ride,owner);
            participant(owner,"ACCEPTED");participant(rider,"ACCEPTED");participant(offline,"ACCEPTED");participant(waiting,"WAITLISTED");
            db.update("""
                    INSERT INTO rides_schema.waypoints(id,ride_id,sequence_order,location_name,latitude,longitude)
                    VALUES(?,?,0,'Home exact address',9.123456,76.123456),(?,?,1,'Private finish',9.23,76.78)
                    """,oldStop,ride,UUID.randomUUID(),ride);
            assertThrows(ResponseStatusException.class,()->recaps.arrival(ride,rider,true));
            db.update("UPDATE rides_schema.rides SET status='COMPLETED' WHERE id=?",ride);
            assertThrows(ResponseStatusException.class,()->recaps.state(ride,waiting));
            recaps.arrival(ride,rider,true);recaps.arrival(ride,rider,true);
            var initial=recaps.state(ride,owner);
            assertEquals(3,initial.required());assertNull(initial.preview());
            assertEquals(List.of(rider),initial.arrivals().stream().filter(RideRecapService.Arrival::reported)
                    .map(RideRecapService.Arrival::userId).toList(),"only the specific rider reported their arrival");
            recaps.arrival(ride,owner,false);
            assertTrue(recaps.state(ride,rider).arrivals().stream().anyMatch(a->a.userId().equals(rider) && a.reported()));
            recaps.arrival(ride,rider,false);
            assertTrue(recaps.state(ride,owner).arrivals().stream().noneMatch(RideRecapService.Arrival::reported));
            assertThrows(ResponseStatusException.class,()->recaps.prepare(ride,rider,true,null));
            recaps.prepare(ride,owner,false,null);
            UUID initialRevision=revision();
            assertNull(recaps.state(ride,rider).preview().plannedKm());assertNull(recaps.state(ride,rider).preview().plannedStops());
            recaps.prepare(ride,owner,true,initialRevision);
            UUID withRoute=revision();
            assertNotEquals(initialRevision,withRoute);
            assertEquals(80,recaps.state(ride,rider).preview().plannedKm());
            recaps.approve(ride,rider,withRoute,true);
            byte[] original=pngWithLocationMetadata();
            String encoded=Base64.getEncoder().encodeToString(original);
            recaps.putPhoto(ride,rider,photo,withRoute,encoded);
            UUID withPhoto=revision();
            assertNotEquals(withPhoto,withRoute);
            assertEquals(0,recaps.state(ride,owner).approvals());
            assertThrows(ResponseStatusException.class,()->recaps.approve(ride,rider,withRoute,true));
            recaps.removePhoto(ride,offline,photo,withPhoto);
            assertEquals(withPhoto,revision(),"another rider cannot remove an upload");
            assertEquals(List.of(photo),recaps.state(ride,rider).myPhotos());
            assertTrue(recaps.state(ride,offline).myPhotos().isEmpty());
            recaps.approve(ride,owner,withPhoto,true);recaps.approve(ride,rider,withPhoto,true);
            assertThrows(ResponseStatusException.class,()->recaps.publish(ride,owner,withPhoto,true),"offline rider must explicitly consent too");
            recaps.approve(ride,offline,withPhoto,true);
            assertThrows(ResponseStatusException.class,()->recaps.publish(ride,rider,withPhoto,true));
            recaps.publish(ride,owner,withPhoto,true);
            UUID link=link();
            assertNull(recaps.state(ride,rider).linkToken(),"the owner manages the share link");
            var preview=recaps.shared(link);
            assertEquals(2,preview.plannedStops());assertEquals(80,preview.plannedKm());
            var sanitized=preview.photos().getFirst();
            assertEquals("image/png",sanitized.mediaType());
            assertFalse(new String(sanitized.image(),StandardCharsets.ISO_8859_1).contains("private-GPS"));
            assertEquals(2,ImageIO.read(new java.io.ByteArrayInputStream(sanitized.image())).getWidth());
            var projection=json.valueToTree(preview);
            assertEquals(3,projection.size());assertTrue(projection.has("planned_km") && projection.has("planned_stops") && projection.has("photos"));
            assertEquals(3,projection.path("photos").get(0).size());
            String serialized=projection.toString();
            for(String hidden:List.of("actual","offline","arrivals","Home exact address","Private home address",owner.toString(),rider.toString(),"9.123456"))
                assertFalse(serialized.contains(hidden),"leaked private recap field "+hidden);

            recaps.approve(ride,offline,withPhoto,false);
            assertThrows(ResponseStatusException.class,()->recaps.shared(link));
            UUID renewed=publishCurrent();
            assertNotEquals(link,renewed);
            recaps.publish(ride,owner,revision(),false);
            assertThrows(ResponseStatusException.class,()->recaps.shared(renewed));
            UUID beforePhotoEdit=publishCurrent();
            recaps.removePhoto(ride,rider,photo,revision());
            assertThrows(ResponseStatusException.class,()->recaps.shared(beforePhotoEdit));
            assertTrue(recaps.state(ride,rider).preview().photos().isEmpty());
            // Enforce the per-recap image cap even across different contributors.
            for(int i=0;i<4;i++) recaps.putPhoto(ride,i%2==0?rider:owner,UUID.randomUUID(),revision(),encoded);
            assertThrows(ResponseStatusException.class,()->recaps.putPhoto(ride,offline,UUID.randomUUID(),revision(),encoded));
            UUID beforeMembership=publishCurrent();
            db.update("UPDATE rides_schema.ride_participants SET status='ACCEPTED' WHERE ride_id=? AND user_id=?",ride,waiting);
            assertThrows(ResponseStatusException.class,()->recaps.shared(beforeMembership));
            assertNull(recaps.state(ride,owner).revision());
            assertEquals(0,count("ride_recap_photos"));
            recaps.prepare(ride,owner,true,null);
            recaps.approve(ride,waiting,revision(),true);
            UUID beforeDeletion=publishCurrent();
            db.update("DELETE FROM auth_schema.users WHERE id=?",waiting);
            assertThrows(ResponseStatusException.class,()->recaps.shared(beforeDeletion));
            assertThrows(ResponseStatusException.class,()->recaps.state(ride,waiting));
            assertEquals(0,count("ride_recap_voters"));

            db.update("UPDATE rides_schema.rides SET route_provider=NULL WHERE id=?",ride);
            recaps.prepare(ride,owner,true,null);
            assertNull(recaps.state(ride,owner).preview().plannedKm(),"unknown historical estimates cannot become verified recorded mileage");
            assertEquals(2,recaps.state(ride,owner).preview().plannedStops());
            assertThrows(ResponseStatusException.class,()->recaps.draftTemplate(ride,rider,json));
            var template=recaps.draftTemplate(ride,owner,json);
            assertEquals("PRIVATE",template.path("privacy").asText());
            assertFalse(template.path("send_invites").asBoolean(true));
            assertEquals("SCHEDULED",template.path("departure_mode").asText());
            assertFalse(template.has("scheduled_at") || template.has("departure_date") || template.has("join_code") || template.has("participants"));
            assertEquals("Home exact address",template.path("waypoints").get(0).path("name").asText());
            assertNotEquals(oldStop.toString(),template.path("waypoints").get(0).path("id").asText());
            assertNull(drafts.get(owner).draft(),"previewing a reuse cannot replace another private draft");
            var saved=drafts.save(owner,0L,template);
            assertEquals(template,saved.draft());assertNull(drafts.get(rider).draft());
            assertThrows(ResponseStatusException.class,()->drafts.save(owner,0L,template),"old review cannot overwrite an existing draft");
            assertDepartureWinsAgainstPendingArrival(source);
            recaps.arrival(ride,rider,true);
            db.update("DELETE FROM auth_schema.users WHERE id=?",owner);
            assertEquals(0,count("ride_recaps"));assertEquals(0,count("ride_arrivals"));assertEquals(0,count("ride_drafts"));
        } finally {
            db.execute("DROP SCHEMA rides_schema CASCADE");
            db.execute("DROP SCHEMA auth_schema CASCADE");
        }
    }

    @Test
    void imageInputHasByteAndPixelLimitsAndRejectsUnsupportedContent() throws Exception {
        assertEquals(HttpStatus.BAD_REQUEST,assertThrows(ResponseStatusException.class,()->RecapImage.fromBase64("not a photo")).getStatusCode());
        var huge="A".repeat(4*((RecapImage.MAX_BYTES+2)/3)+1);
        assertEquals(HttpStatus.PAYLOAD_TOO_LARGE,assertThrows(ResponseStatusException.class,()->RecapImage.fromBase64(huge)).getStatusCode());
        var bytes=new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(1601,1,BufferedImage.TYPE_INT_RGB),"png",bytes);
        String wide=Base64.getEncoder().encodeToString(bytes.toByteArray());
        assertEquals(HttpStatus.PAYLOAD_TOO_LARGE,assertThrows(ResponseStatusException.class,()->RecapImage.fromBase64(wide)).getStatusCode());
    }
    private void assertDepartureWinsAgainstPendingArrival(DriverManagerDataSource source) throws Exception {
        // Hold the same ride lock used by membership commands, then let an already-started
        // arrival request observe the committed departure before it may write anything.
        try (var departure=source.getConnection(); var worker=Executors.newSingleThreadExecutor()) {
            departure.setAutoCommit(false);
            try {
                int blocker;
                try (var lock=departure.prepareStatement("SELECT pg_backend_pid() FROM rides_schema.rides WHERE id=? FOR UPDATE")) {
                    lock.setObject(1,ride);
                    try(var result=lock.executeQuery()) { assertTrue(result.next()); blocker=result.getInt(1); }
                }
                var arrival=worker.submit(()->assertThrows(ResponseStatusException.class,()->recaps.arrival(ride,offline,true)));
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(6);
                boolean blocked=false;
                while(!blocked && System.nanoTime()<deadline) {
                    blocked=Boolean.TRUE.equals(db.queryForObject("""
                        SELECT EXISTS(SELECT FROM pg_stat_activity WHERE ?=ANY(pg_blocking_pids(pid)))
                        """,Boolean.class,blocker));
                    if(!blocked) Thread.sleep(25);
                }
                assertTrue(blocked,"arrival should be waiting for the member change to finish");
                try(var remove=departure.prepareStatement("DELETE FROM rides_schema.ride_participants WHERE ride_id=? AND user_id=?")) {
                    remove.setObject(1,ride); remove.setObject(2,offline);
                    assertEquals(1,remove.executeUpdate());
                }
                departure.commit();
                assertEquals(HttpStatus.NOT_FOUND,arrival.get(5,TimeUnit.SECONDS).getStatusCode());
                assertEquals(0,db.queryForObject("SELECT count(*) FROM rides_schema.ride_arrivals WHERE ride_id=? AND user_id=?",
                    Integer.class,ride,offline));
            } finally {
                departure.rollback();
            }
        }
    }

    private UUID revision() { return recaps.state(ride,owner).revision(); }
    private UUID link() { return recaps.state(ride,owner).linkToken(); }
    private UUID publishCurrent() {
        UUID revision=revision();
        for(UUID voter:List.of(owner,rider,offline)) recaps.approve(ride,voter,revision,true);
        recaps.publish(ride,owner,revision,true);
        return link();
    }
    private void participant(UUID id,String status) {
        db.update("INSERT INTO rides_schema.ride_participants(id,ride_id,user_id,status) VALUES(?,?,?,?)",UUID.randomUUID(),ride,id,status);
    }
    private int count(String table) { return db.queryForObject("SELECT count(*) FROM rides_schema."+table,Integer.class); }

    private byte[] pngWithLocationMetadata() throws Exception {
        var generated=new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(2,2,BufferedImage.TYPE_INT_RGB),"png",generated);
        byte[] png=generated.toByteArray();
        var output=new ByteArrayOutputStream();
        try(var stream=new DataOutputStream(output)) {
            // Insert a valid PNG tEXt chunk after IHDR. ImageIO must decode and re-encode, not pass through.
            stream.write(png,0,33);
            byte[] type="tEXt".getBytes(StandardCharsets.US_ASCII), data="Location\0private-GPS".getBytes(StandardCharsets.US_ASCII);
            stream.writeInt(data.length);stream.write(type);stream.write(data);
            var crc=new CRC32();crc.update(type);crc.update(data);stream.writeInt((int)crc.getValue());
            stream.write(png,33,png.length-33);
        }
        return output.toByteArray();
    }
    private void schema() throws Exception {
        db.execute("""
                CREATE TABLE auth_schema.users(id uuid PRIMARY KEY,is_active boolean);
                CREATE TABLE rides_schema.rides(id uuid PRIMARY KEY,creator_id uuid REFERENCES auth_schema.users ON DELETE CASCADE,
                    title text,status text,total_distance_km double precision,vehicle_profile text,approval_policy text,
                    experience_level text,pace_policy text,terrain text,pillion_policy text,participant_cap int);
                CREATE TABLE rides_schema.ride_participants(id uuid PRIMARY KEY,ride_id uuid REFERENCES rides_schema.rides ON DELETE CASCADE,
                    user_id uuid REFERENCES auth_schema.users ON DELETE CASCADE,status text,UNIQUE(ride_id,user_id));
                CREATE TABLE rides_schema.waypoints(id uuid PRIMARY KEY,ride_id uuid REFERENCES rides_schema.rides ON DELETE CASCADE,
                    sequence_order int,location_name text,latitude double precision,longitude double precision,stop_kind text,dwell_minutes int);
                """);
        for(String migration:List.of("V20__account_ride_drafts.sql","V28__ride_bike_choices.sql",
                "V29__ride_route_provenance.sql","V30__consented_ride_recap.sql")) {
            try(var sql=getClass().getResourceAsStream("/db/migration/"+migration)) {
                assertNotNull(sql);db.execute(new String(sql.readAllBytes(),StandardCharsets.UTF_8));
            }
        }
    }
}
