package com.ridersync.rental;

import com.ridersync.rental.domain.*;
import com.ridersync.rental.repository.*;
import com.ridersync.rental.service.RentalOwnerService;
import jakarta.persistence.EntityManager;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Test;
import org.locationtech.jts.geom.Coordinate;
import org.locationtech.jts.geom.GeometryFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import java.math.BigDecimal;
import java.util.UUID;
import java.util.Set;
import java.util.List;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.ridersync.rental.dto.BookingOwnerDto;
import static org.junit.jupiter.api.Assertions.*;

@DataJpaTest(properties={"spring.jpa.hibernate.ddl-auto=none","spring.jpa.properties.hibernate.generate_statistics=true","spring.flyway.schemas=rental_schema","spring.flyway.default-schema=rental_schema"})
@AutoConfigureTestDatabase(replace=AutoConfigureTestDatabase.Replace.NONE)
@Import(RentalOwnerService.class)
@Testcontainers
class RentalOwnerQueryIntegrationTest {
    @Container static PostgreSQLContainer<?> postgres=new PostgreSQLContainer<>(DockerImageName.parse("postgis/postgis:15-3.3").asCompatibleSubstituteFor("postgres")).withInitScript("rental-test-init.sql");
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url",postgres::getJdbcUrl);
        registry.add("spring.datasource.username",postgres::getUsername);
        registry.add("spring.datasource.password",postgres::getPassword);
    }
    @Autowired RentalOwnerService service;
    @Autowired RentalListingRepository listings;
    @Autowired RentalListingPhotoRepository photos;
    @Autowired AgencyRepository agencies;
    @Autowired EntityManager entityManager;

    @Autowired BookingRepository bookings;

    private RentalListing listing(UUID owner, ListingStatus status) {
        var listing = new RentalListing();
        listing.setOwnerUserId(owner); listing.setMotorcycleId(UUID.randomUUID());
        Agency agency=agencies.findByOwnerUserId(owner).orElseGet(() -> {
            Agency a=new Agency(); a.setOwnerUserId(owner); a.setName("Query test agency"); return agencies.save(a);
        });
        listing.setAgency(agency); listing.setListingType(ListingType.AGENCY); listing.setStatus(status);
        listing.setBikeTitle("Precision test bike"); listing.setHasRentalPermission(true);
        listing.setMake("Honda"); listing.setModel("CB"); listing.setYear(2020);
        var pickup = new org.locationtech.jts.geom.GeometryFactory().createPoint(new org.locationtech.jts.geom.Coordinate(76,9));
        pickup.setSRID(4326);
        listing.setLocation(pickup);
        listing.setDailyPrice(new BigDecimal("100"));
        return listings.save(listing);
    }

    private void booking(RentalListing listing, BookingStatus status, int index) {
        booking(listing, status, index % 2 == 0 ? PaymentStatus.PAID : PaymentStatus.UNPAID,
                BigDecimal.valueOf((index + 1) * 10), index);
    }

    private void booking(RentalListing listing, BookingStatus status, PaymentStatus payment, BigDecimal amount, int index) {
        var b = new Booking(); b.setListing(listing); b.setRenterUserId(UUID.randomUUID());
        b.setStatus(status); b.setPaymentStatus(payment); b.setCurrency("INR");
        b.setPricingUnit(PricingUnit.DAILY); b.setUnitPrice(BigDecimal.TEN);
        b.setTotalAmount(amount);
        var start = java.time.ZonedDateTime.now().plusDays(index);
        b.setRentalPeriod(io.hypersistence.utils.hibernate.type.range.Range.closedOpen(start,start.plusHours(1)));
        bookings.save(b);
    }

    @Test void ownerTotalsAndBookingDetailsUseFixedQueryCountsAndPreserveFinancialRules() {
        UUID owner=UUID.randomUUID();
        var a=listing(owner,ListingStatus.ACTIVE); var b=listing(owner,ListingStatus.INACTIVE);
        for (int i=0;i<BookingStatus.values().length;i++) {
            booking(a,BookingStatus.values()[i],i); booking(b,BookingStatus.values()[i],i);
        }
        booking(listing(UUID.randomUUID(),ListingStatus.ACTIVE),BookingStatus.ACTIVE,2);
        entityManager.flush();entityManager.clear();
        var stats=entityManager.getEntityManagerFactory().unwrap(SessionFactory.class).getStatistics();
        stats.clear();
        var dashboard=service.getDashboard(owner);
        assertEquals(5,stats.getPrepareStatementCount(),"Dashboard must use five queries regardless of the number of bikes/bookings");
        assertEquals(2,dashboard.getOverview().getTotalBikes());
        assertEquals(1,dashboard.getOverview().getActiveListings());
        assertEquals(2,dashboard.getOverview().getPendingBookings());
        assertEquals(0,new BigDecimal("180").compareTo(dashboard.getFinancialSummary().bookedValue()));
        assertEquals(0,new BigDecimal("120").compareTo(dashboard.getOverview().getUnpaidAmount()));
        assertEquals(100,dashboard.getOverview().getUtilizationRate());
        assertTrue(dashboard.getUpcomingBookings().stream().allMatch(dto -> "Precision test bike".equals(dto.getBikeTitle())));
        entityManager.clear();stats.clear();
        var analytics=service.getOwnerAnalytics(owner);
        assertEquals(1,stats.getPrepareStatementCount());
        assertEquals(12,analytics.getTotalBookings());
        assertEquals(6,analytics.getBookingsByStatus().size());
        assertTrue(analytics.getBookingsByStatus().values().stream().allMatch(count -> count==2));
        assertEquals(dashboard.getFinancialSummary(), analytics.getFinancialSummary());
        assertNull(analytics.getPaidRevenue());
        assertEquals(0,new BigDecimal("120").compareTo(analytics.getPendingRevenue()));
        entityManager.clear();stats.clear();
        assertEquals(12,service.getOwnerBookings(owner,null,null).size());
        assertEquals(1,stats.getPrepareStatementCount(),"Booking details must not issue one listing query per bike");
        var empty=service.getOwnerAnalytics(UUID.randomUUID());
        assertEquals(0,empty.getTotalBookings());
        assertEquals(0,empty.getFinancialSummary().bookedValue().signum());
        assertEquals(0,empty.getFinancialSummary().outstandingAmount().signum());
        assertNull(empty.getFinancialSummary().getCollectedAmount());
    }
    @Test void financialSummaryReconcilesToTheOwnersLedgerAcrossEveryBookingAndPaymentStatus() {
        UUID owner = UUID.randomUUID();
        var first = listing(owner, ListingStatus.ACTIVE);
        var second = listing(owner, ListingStatus.INACTIVE);
        int index = -18;
        for (BookingStatus status : BookingStatus.values()) {
            for (PaymentStatus payment : PaymentStatus.values()) {
                BigDecimal price = new BigDecimal("1200.01").add(BigDecimal.valueOf(index, 2));
                booking(index % 2 == 0 ? first : second, status, payment, price, index++);
            }
        }
        booking(listing(UUID.randomUUID(), ListingStatus.ACTIVE), BookingStatus.COMPLETED,
                PaymentStatus.UNPAID, new BigDecimal("87654.32"), 0);
        entityManager.flush();
        entityManager.clear();

        var ledger = service.getOwnerBookings(owner, null, null);
        assertEquals(30, ledger.size());
        var accepted = Set.of(BookingStatus.CONFIRMED, BookingStatus.ACTIVE, BookingStatus.COMPLETED);
        var openPayment = Set.of(PaymentStatus.UNPAID, PaymentStatus.PENDING, PaymentStatus.FAILED);
        var booked = ledger.stream().filter(row -> accepted.contains(row.getStatus())).toList();
        var outstanding = booked.stream().filter(row -> openPayment.contains(row.getPaymentStatus())).toList();
        assertEquals(15, booked.size());
        assertEquals(9, outstanding.size());
        var dashboard = service.getDashboard(owner);
        var summary = dashboard.getFinancialSummary();
        assertEquals(0, valueOf(booked).compareTo(summary.bookedValue()));
        assertEquals(0, valueOf(outstanding).compareTo(summary.outstandingAmount()));
        assertEquals(summary, service.getOwnerAnalytics(owner).getFinancialSummary());
        for (var bike : dashboard.getBikePerformance()) {
            var rows = booked.stream().filter(row -> row.getListingId().equals(bike.getListingId())).toList();
            assertEquals(rows.size(), bike.getBookingsCount());
            assertEquals(0, valueOf(rows).compareTo(bike.getBookedValue()));
            assertNull(bike.getRevenue());
        }
        var json = new ObjectMapper().valueToTree(summary);
        for (String field : List.of("collectedAmount", "refundedAmount", "payoutAmount")) {
            assertTrue(json.has(field) && json.get(field).isNull(), field + " must be explicitly unavailable");
        }
        assertNull(dashboard.getOverview().getTotalRevenue());
    }

    @Test void aliasesUsePhysicalUtilizationAndFiltersAndPickupOrderingAreIndependentOfCreation() {
        var owner=UUID.randomUUID();
        var first=listing(owner,ListingStatus.ACTIVE);
        var alias=listing(owner,ListingStatus.ACTIVE);
        alias.setMotorcycleId(first.getMotorcycleId());
        for(int i=1;i<=7;i++) booking(i==1 ? first : alias,BookingStatus.PENDING,i);
        booking(alias,BookingStatus.ACTIVE,9);
        booking(alias,BookingStatus.CONFIRMED,-2);
        entityManager.flush();
        entityManager.createNativeQuery("""
                UPDATE rental_schema.bookings SET rental_period=tstzrange(now()-interval '10 minutes',now()+interval '1 hour','[)')
                  WHERE listing_id=:bike AND status='CONFIRMED'
                """).setParameter("bike",alias.getId()).executeUpdate();
        entityManager.clear();
        var dashboard=service.getDashboard(owner);
        assertEquals(1,dashboard.getOverview().getTotalBikes());
        assertEquals(100.0,dashboard.getOverview().getUtilizationRate());
        assertEquals(first.getId(),dashboard.getUpcomingBookings().get(0).getListingId());
        var filtered=service.getOwnerBookings(owner,BookingStatus.PENDING,first.getId(),0,1);
        assertEquals(1,filtered.size());
        assertEquals(first.getId(),filtered.get(0).getListingId());
        assertTrue(service.getOwnerBookings(owner,BookingStatus.PENDING,first.getId(),1,1).isEmpty());
        var pageOne=service.getOwnerBookings(owner,BookingStatus.PENDING,null,0,3);
        var pageTwo=service.getOwnerBookings(owner,BookingStatus.PENDING,null,1,3);
        assertEquals(3,pageOne.size()); assertEquals(3,pageTwo.size());
        assertTrue(pageOne.stream().noneMatch(b->pageTwo.stream().anyMatch(t->t.getId().equals(b.getId()))));
    }

    @Test void historyCursorsSurviveDeletionOfTheBoundaryAndInsertionOfANewerBooking() {
        UUID owner=UUID.randomUUID();
        var bike=listing(owner,ListingStatus.ACTIVE);
        for(int i=1;i<=4;i++) booking(bike,BookingStatus.PENDING,i);
        entityManager.flush();
        entityManager.createNativeQuery("UPDATE rental_schema.bookings SET created_at=timestamp with time zone '2025-01-01 00:00:00+00' WHERE listing_id=:bike")
            .setParameter("bike",bike.getId()).executeUpdate();
        entityManager.clear();
        var expected=service.getOwnerBookings(owner,null,null,0,4,null);
        var first=expected.get(0);
        assertEquals(first.getCursor(),service.getOwnerCalendar(owner,0,1,null).get(0).getCursor());
        bookings.deleteById(first.getId()); bookings.flush();
        booking(bike,BookingStatus.PENDING,10); entityManager.flush();
        var next=service.getOwnerBookings(owner,null,null,0,4,first.getCursor());
        assertEquals(expected.subList(1,4).stream().map(BookingOwnerDto::getId).toList(),next.stream().map(BookingOwnerDto::getId).toList());
        assertEquals(next.stream().map(BookingOwnerDto::getId).toList(),service.getOwnerCalendar(owner,0,4,first.getCursor()).stream()
            .map(com.ridersync.rental.dto.OwnerCalendarDto::getBookingId).toList());
        assertThrows(org.springframework.web.server.ResponseStatusException.class,()->service.getOwnerBookings(owner,null,null,0,4,"invalid"));
    }

    @Test void anUnspecifiedLegacyCurrencyDoesNotBecomeAnInrTotal() {
        var owner=UUID.randomUUID();
        var bike=listing(owner,ListingStatus.ACTIVE);
        booking(bike,BookingStatus.CONFIRMED,PaymentStatus.UNPAID,new BigDecimal("300.25"),1);
        booking(bike,BookingStatus.COMPLETED,PaymentStatus.PAID,new BigDecimal("800.50"),2);
        entityManager.flush();
        entityManager.createNativeQuery("UPDATE rental_schema.bookings SET currency=NULL WHERE listing_id=:bike AND status='COMPLETED'")
                .setParameter("bike",bike.getId()).executeUpdate();
        entityManager.clear();
        var summary=service.getDashboard(owner).getFinancialSummary();
        assertEquals("INR",summary.getCurrency());
        assertEquals(1,summary.unknownCurrencyBookings());
        assertEquals(0,new BigDecimal("300.25").compareTo(summary.bookedValue()));
        assertNull(summary.getCollectedAmount());
        assertNull(summary.getPayoutAmount());
    }

    private BigDecimal valueOf(List<BookingOwnerDto> rows) {
        return rows.stream().map(BookingOwnerDto::getTotalAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

}
