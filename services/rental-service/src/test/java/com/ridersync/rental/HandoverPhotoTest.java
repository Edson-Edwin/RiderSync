package com.ridersync.rental;

import com.ridersync.rental.service.BookingFieldException;
import com.ridersync.rental.service.HandoverImage;
import com.ridersync.rental.service.HandoverPhotoService;
import com.ridersync.rental.service.HandoverService;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

class HandoverPhotoTest {
    private final UUID booking=UUID.randomUUID(), owner=UUID.randomUUID(), renter=UUID.randomUUID();
    private JdbcTemplate db;
    private TransactionTemplate tx;
    private HandoverPhotoService photos;
    private HandoverService handovers;
    private HandoverImage image;

    private static byte[] png(int width,int height) throws Exception {
        var out=new ByteArrayOutputStream();
        assertTrue(ImageIO.write(new BufferedImage(width,height,BufferedImage.TYPE_INT_RGB),"png",out));
        return out.toByteArray();
    }

    @Test
    void storesOnlyDecodedPixelsAndRejectsUnsupportedOrLargeInputs() throws Exception {
        var original=new ByteArrayOutputStream();
        original.write(png(2,3));
        original.write("private GPS metadata after image".getBytes(StandardCharsets.UTF_8));
        HandoverImage safe=HandoverImage.fromBase64(Base64.getEncoder().encodeToString(original.toByteArray()));
        assertEquals("image/png",safe.contentType());
        assertFalse(new String(safe.bytes(),StandardCharsets.ISO_8859_1).contains("private GPS"));
        var decoded=ImageIO.read(new java.io.ByteArrayInputStream(safe.bytes()));
        assertEquals(2,decoded.getWidth());
        assertEquals(3,decoded.getHeight());

        var jpeg=new ByteArrayOutputStream();
        assertTrue(ImageIO.write(new BufferedImage(2,3,BufferedImage.TYPE_INT_RGB),"jpeg",jpeg));
        var comment="Private camera location".getBytes(StandardCharsets.UTF_8);
        var withComment=new ByteArrayOutputStream();
        var encoded=jpeg.toByteArray();
        withComment.write(encoded,0,2);
        withComment.write(new byte[]{(byte)0xff,(byte)0xfe,0,(byte)(comment.length+2)});
        withComment.write(comment);
        withComment.write(encoded,2,encoded.length-2);
        var cleanJpeg=HandoverImage.fromBase64(Base64.getEncoder().encodeToString(withComment.toByteArray()));
        assertEquals("image/jpeg",cleanJpeg.contentType());
        assertFalse(new String(cleanJpeg.bytes(),StandardCharsets.ISO_8859_1).contains("Private camera location"));
        assertEquals(413,assertThrows(ResponseStatusException.class,
                ()->HandoverImage.fromBase64(Base64.getEncoder().encodeToString(png(2049,1)))).getStatusCode().value());
        assertThrows(ResponseStatusException.class,()->HandoverImage.fromBase64("not base64"));
        assertThrows(ResponseStatusException.class,()->HandoverImage.fromBase64("aGVsbG8="));
    }

    @Test
    void isolatesDraftsPinsReviewAccessAndErasesAfterResolution() throws Exception {
        String url=System.getenv("RIDERSYNC_FLEET_TEST_JDBC_URL");
        assumeTrue(url!=null && !url.isBlank(),"Provide a dedicated empty PostgreSQL test database.");
        var ds=new DriverManagerDataSource(url,System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        db=new JdbcTemplate(ds);
        tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
        handovers=new HandoverService(db);
        photos=new HandoverPhotoService(db,handovers);
        image=HandoverImage.fromBase64(Base64.getEncoder().encodeToString(png(4,4)));
        db.execute("CREATE SCHEMA rental_schema");
        try {
            db.execute("""
                    CREATE TABLE rental_schema.rental_listings(id uuid PRIMARY KEY,owner_user_id uuid NOT NULL);
                    CREATE TABLE rental_schema.bookings(id uuid PRIMARY KEY,listing_id uuid REFERENCES rental_schema.rental_listings,
                        renter_user_id uuid NOT NULL,status text NOT NULL);
                    CREATE TABLE rental_schema.booking_status_history(booking_id uuid,status text,changed_at timestamptz);
                    """);
            for(String migration:List.of("V18__handover_evidence.sql","V19__private_handover_photos.sql")) {
                try(var sql=getClass().getResourceAsStream("/db/migration/"+migration)) {
                    assertNotNull(sql);
                    db.execute(new String(sql.readAllBytes(),StandardCharsets.UTF_8));
                }
            }
            var listing=UUID.randomUUID();
            db.update("INSERT INTO rental_schema.rental_listings VALUES(?,?)",listing,owner);
            db.update("INSERT INTO rental_schema.bookings VALUES(?,?,?,'ACTIVE')",booking,listing,renter);
            UUID bystander=UUID.randomUUID(),support=UUID.randomUUID(),unselected=UUID.randomUUID(),chosen=UUID.randomUUID();
            var staged=store("PICKUP",owner,unselected);
            assertFalse(staged.bound());
            assertEquals(staged,store("PICKUP",owner,unselected));
            List<UUID> unused=List.of(UUID.randomUUID(),UUID.randomUUID(),UUID.randomUUID());
            for (UUID id:unused) store("PICKUP",owner,id);
            assertEquals(409,assertThrows(ResponseStatusException.class,()->store("PICKUP",owner,UUID.randomUUID())).getStatusCode().value());
            store("PICKUP",renter,chosen);
            for (UUID id:unused) tx.executeWithoutResult(t->photos.deleteDraft(booking,"PICKUP",owner,id));
            assertThrows(ResponseStatusException.class,()->photos.get(booking,"PICKUP",renter,false,unselected));
            assertThrows(ResponseStatusException.class,()->photos.list(booking,"PICKUP",bystander,true));
            assertThrows(ResponseStatusException.class,()->store("PICKUP",bystander,UUID.randomUUID()));
            assertThrows(RuntimeException.class,()->submit("PICKUP",renter,1,unselected));
            assertTrue(handovers.summary(booking,owner,false).revisions().isEmpty(),"an invalid draft cannot leave a partially saved revision");
            submit("PICKUP",owner,1,unselected);
            assertEquals(unselected,photos.get(booking,"PICKUP",renter,false,unselected).id());
            store("PICKUP",renter,chosen);
            submit("PICKUP",renter,2,chosen);
            tx.executeWithoutResult(t->handovers.acknowledge(booking,owner,"PICKUP",2));
            tx.executeWithoutResult(t->handovers.acknowledge(booking,renter,"PICKUP",2));
            assertThrows(BookingFieldException.class,()->store("PICKUP",owner,UUID.randomUUID()));
            assertTrue(store("PICKUP",renter,chosen).bound(),"a retry of an accepted upload remains idempotent");
            UUID returned=UUID.randomUUID(),draft=UUID.randomUUID(),stale=UUID.randomUUID();
            store("RETURN",owner,returned);
            store("RETURN",renter,draft);
            store("RETURN",owner,stale);
            db.update("UPDATE rental_schema.handover_photos SET created_at=now()-interval '25 hours',next_retention_check=now() WHERE id=?",stale);
            assertThrows(ResponseStatusException.class,()->photos.get(booking,"RETURN",owner,false,stale));
            photos.purgeExpired();
            assertEquals(0,count(stale));
            submit("RETURN",owner,1,returned);
            db.update("""
                    INSERT INTO rental_schema.handover_disputes(booking_id,status,stage,revision,assigned_reviewer)
                    VALUES(?,'ESCALATED','RETURN',1,?)
                    """,booking,support);
            db.update("UPDATE rental_schema.handover_evidence_windows SET returned_at=now()-interval '40 days' WHERE booking_id=?",booking);
            db.update("UPDATE rental_schema.handover_photos SET next_retention_check=now() WHERE booking_id=?",booking);
            photos.purgeExpired();
            assertThrows(ResponseStatusException.class,()->photos.get(booking,"RETURN",support,false,returned));
            assertThrows(ResponseStatusException.class,()->photos.get(booking,"RETURN",bystander,true,returned));
            assertEquals(List.of(returned),photos.list(booking,"RETURN",support,true).photos().stream().map(HandoverPhotoService.Metadata::id).toList());
            assertEquals(chosen,photos.get(booking,"PICKUP",support,true,chosen).id());
            assertThrows(ResponseStatusException.class,()->photos.get(booking,"PICKUP",support,true,unselected));
            assertThrows(ResponseStatusException.class,()->photos.get(booking,"RETURN",support,true,draft));
            assertThrows(ResponseStatusException.class,()->photos.deleteDraft(booking,"RETURN",renter,returned));
            tx.executeWithoutResult(t->photos.deleteDraft(booking,"RETURN",renter,draft));
            db.update("UPDATE rental_schema.handover_disputes SET status='RESOLVED',resolved_at=now() WHERE booking_id=?",booking);
            assertThrows(ResponseStatusException.class,()->photos.get(booking,"RETURN",support,true,returned));
            assertEquals(returned,photos.get(booking,"RETURN",renter,false,returned).id(),"resolution starts its own 30-day window");
            db.update("UPDATE rental_schema.handover_disputes SET status='RESOLVED',resolved_at=now()-interval '31 days' WHERE booking_id=?",booking);
            assertThrows(ResponseStatusException.class,()->photos.get(booking,"RETURN",renter,false,returned));
            assertEquals(1,count(returned),"reads must deny expired photos even before the physical sweep");
            photos.purgeExpired();
            assertEquals(0,count(returned));
            assertEquals(0,count(chosen));
            assertEquals(0,count(unselected));
        } finally {
            db.execute("DROP SCHEMA rental_schema CASCADE");
        }
    }

    private int count(UUID id) {
        return db.queryForObject("SELECT count(*) FROM rental_schema.handover_photos WHERE id=?",Integer.class,id);
    }

    private HandoverPhotoService.Metadata store(String stage,UUID who,UUID id) {
        return tx.execute(t->photos.store(booking,stage,who,id,image));
    }

    private void submit(String stage,UUID who,int version,UUID photo) {
        var checklist=new HandoverService.Checklist(BigDecimal.TEN,BigDecimal.TEN,"Helmet","Scratch",List.of(photo));
        tx.executeWithoutResult(t->handovers.submit(booking,who,stage,version,checklist));
    }
}
