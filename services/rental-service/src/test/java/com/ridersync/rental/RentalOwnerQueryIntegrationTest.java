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
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import java.math.BigDecimal;
import java.util.UUID;
import java.util.HashSet;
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
        var b = new Booking(); b.setListing(listing); b.setRenterUserId(UUID.randomUUID());
        b.setStatus(status); b.setPaymentStatus(index%2==0?PaymentStatus.PAID:PaymentStatus.UNPAID);
        b.setPricingUnit(PricingUnit.DAILY); b.setUnitPrice(BigDecimal.TEN);
        b.setTotalAmount(BigDecimal.valueOf((index+1)*10));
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
        assertEquals(0,new BigDecimal("180").compareTo(dashboard.getOverview().getTotalRevenue()));
        assertEquals(0,new BigDecimal("240").compareTo(dashboard.getOverview().getUnpaidAmount()));
        assertEquals(100,dashboard.getOverview().getUtilizationRate());
        assertTrue(dashboard.getUpcomingBookings().stream().allMatch(dto -> "Precision test bike".equals(dto.getBikeTitle())));
        entityManager.clear();stats.clear();
        var analytics=service.getOwnerAnalytics(owner);
        assertEquals(2,stats.getPrepareStatementCount());
        assertEquals(12,analytics.getTotalBookings());
        assertEquals(6,analytics.getBookingsByStatus().size());
        assertTrue(analytics.getBookingsByStatus().values().stream().allMatch(count -> count==2));
        assertEquals(0,new BigDecimal("180").compareTo(analytics.getPaidRevenue()));
        assertEquals(0,new BigDecimal("240").compareTo(analytics.getPendingRevenue()));
        entityManager.clear();stats.clear();
        assertEquals(12,service.getOwnerBookings(owner,null,null).size());
        assertEquals(1,stats.getPrepareStatementCount(),"Booking details must not issue one listing query per bike");
        var empty=service.getOwnerAnalytics(UUID.randomUUID());
        assertEquals(0,empty.getTotalBookings()); assertEquals(0,empty.getTotalRevenue().signum());
    }
}
