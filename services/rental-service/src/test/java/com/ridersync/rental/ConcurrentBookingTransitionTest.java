package com.ridersync.rental;

import com.ridersync.rental.domain.BookingStatus;
import com.ridersync.rental.repository.BookingRepository;
import com.ridersync.rental.service.BookingService;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;

class ConcurrentBookingTransitionTest extends AbstractIntegrationTest {
    @Autowired JdbcTemplate db;
    @Autowired BookingService service;
    @Autowired BookingRepository bookings;
    @Autowired PlatformTransactionManager transactions;

    @Test void simultaneousConfirmationAndCancellationHaveOneWinner() throws Exception {
        UUID owner=UUID.randomUUID(), renter=UUID.randomUUID(), agency=UUID.randomUUID(), listing=UUID.randomUUID(), booking=UUID.randomUUID();
        db.update("INSERT INTO rental_schema.agencies(id,owner_user_id,name) VALUES(?,?,'Test agency')",agency,owner);
        db.update("INSERT INTO rental_schema.rental_listings(id,motorcycle_id,owner_user_id,agency_id,listing_type,status,has_rental_permission,make,model,year,location,daily_price) VALUES(?,?,?,?, 'AGENCY','ACTIVE',true,'Honda','CB',2020,ST_MakePoint(76,9)::geography,500)",listing,UUID.randomUUID(),owner,agency);
        db.update("INSERT INTO rental_schema.bookings(id,listing_id,renter_user_id,rental_period,status,payment_status,pricing_unit,unit_price,total_amount) VALUES(?,?,?,tstzrange(now()+interval '1 day',now()+interval '2 days'),'PENDING','UNPAID','DAILY',500,500)",booking,listing,renter);
        CyclicBarrier readBoth=new CyclicBarrier(2);
        ExecutorService pool=Executors.newFixedThreadPool(2);
        try {
            var results=new ArrayList<Future<Integer>>();
            for (BookingStatus status : List.of(BookingStatus.CONFIRMED,BookingStatus.CANCELLED)) results.add(pool.submit(() -> {
                try {
                    new TransactionTemplate(transactions).executeWithoutResult(tx -> {
                        bookings.findById(booking).orElseThrow(); // same pre-update state on both real connections
                        try { readBoth.await(10,TimeUnit.SECONDS); } catch(Exception e) { throw new RuntimeException(e); }
                        service.updateBookingStatus(booking,status==BookingStatus.CONFIRMED?owner:renter,status);
                    });
                    return 200;
                } catch(ResponseStatusException conflict) { return conflict.getStatusCode().value(); }
            }));
            assertThat(List.of(results.get(0).get(20,TimeUnit.SECONDS),results.get(1).get(20,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,409);
            assertThat(db.queryForObject("SELECT count(*) FROM rental_schema.outbox_events WHERE aggregate_id=? AND event_type='BOOKING_STATUS_CHANGED'",Integer.class,booking.toString())).isEqualTo(1);
        } finally { pool.shutdownNow(); }
    }
}
