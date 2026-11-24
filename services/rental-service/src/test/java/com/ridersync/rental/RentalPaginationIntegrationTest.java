package com.ridersync.rental;

import com.ridersync.rental.domain.*;
import com.ridersync.rental.dto.RentalListingDto;
import com.ridersync.rental.repository.*;
import com.ridersync.rental.service.PickupScheduleService;
import com.ridersync.rental.service.RentalListingService;
import jakarta.persistence.EntityManager;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Test;
import org.locationtech.jts.geom.Coordinate;
import org.locationtech.jts.geom.GeometryFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.ImportAutoConfiguration;
import org.springframework.boot.jackson2.autoconfigure.Jackson2AutoConfiguration;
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
import java.time.DayOfWeek;
import java.util.List;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

@DataJpaTest(properties={"spring.jpa.hibernate.ddl-auto=none","spring.jpa.properties.hibernate.generate_statistics=true","spring.flyway.schemas=rental_schema","spring.flyway.default-schema=rental_schema"})
@AutoConfigureTestDatabase(replace=AutoConfigureTestDatabase.Replace.NONE)
@Import({RentalListingService.class, PickupScheduleService.class})
@ImportAutoConfiguration(Jackson2AutoConfiguration.class)
@Testcontainers
class RentalPaginationIntegrationTest {
    @Container static PostgreSQLContainer<?> postgres=new PostgreSQLContainer<>(DockerImageName.parse("postgis/postgis:15-3.3").asCompatibleSubstituteFor("postgres")).withInitScript("rental-test-init.sql");
    @DynamicPropertySource static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url",postgres::getJdbcUrl);
        registry.add("spring.datasource.username",postgres::getUsername);
        registry.add("spring.datasource.password",postgres::getPassword);
    }
    @Autowired RentalListingService service;
    @Autowired PickupScheduleService pickupSchedules;
    @Autowired RentalListingRepository listings;
    @Autowired RentalListingPhotoRepository photos;
    @Autowired AgencyRepository agencies;
    @Autowired EntityManager entityManager;

    @Test void agencyOrderPreservesDistancePaging() {
        UUID owner=UUID.randomUUID();
        Agency agency=new Agency();agency.setOwnerUserId(owner);agency.setName("Agency");agency=agencies.save(agency);
        for (int i=0;i<2;i++) {
            RentalListing listing=new RentalListing();listing.setOwnerUserId(owner);listing.setMotorcycleId(UUID.randomUUID());listing.setAgency(agency);
            listing.setListingType(ListingType.AGENCY);listing.setBikeTitle("Agency bike "+i);listing.setStatus(ListingStatus.ACTIVE);listing.setHasRentalPermission(true);
            listing.setMake("Honda"); listing.setModel("CB"); listing.setYear(2020);
            listing.setDailyPrice(BigDecimal.TEN);
            var point=new GeometryFactory().createPoint(new Coordinate(76+i*0.01,9));point.setSRID(4326);listing.setLocation(point);
            listings.save(listing);
        }
        entityManager.flush();entityManager.clear();
        assertEquals("Agency bike 0", service.findActivePage(76,9,10000,0,1,"ALL","type_agency").get(0).getBikeTitle());
        assertEquals("Agency bike 1", service.findActivePage(76,9,10000,1,1,"ALL","type_agency").get(0).getBikeTitle());
    }

    @Test void pagesUseBoundedBatchedPhotoQueriesAndGlobalFilters() {
        UUID owner=UUID.randomUUID();
        Agency agency=new Agency();agency.setOwnerUserId(owner);agency.setName("Agency");agency=agencies.save(agency);
        for(int i=0;i<5;i++) {
            RentalListing listing=new RentalListing();listing.setOwnerUserId(owner);listing.setMotorcycleId(UUID.randomUUID());listing.setAgency(agency);
            listing.setListingType(ListingType.AGENCY);listing.setStatus(ListingStatus.ACTIVE);listing.setHasRentalPermission(true);
            listing.setMake("Honda"); listing.setModel("CB"); listing.setYear(2020);
            listing.setDailyPrice(BigDecimal.valueOf(100+i));listing.setBikeTitle("Bike "+i);
            var point=new GeometryFactory().createPoint(new Coordinate(76+i*0.001,9));point.setSRID(4326);listing.setLocation(point);
            listing=listings.save(listing);
            RentalListingPhoto photo=new RentalListingPhoto();photo.setListing(listing);photo.setMediaUrl("https://example.com/photo.png");photos.save(photo);
        }
        entityManager.flush();entityManager.clear();
        var statistics=entityManager.getEntityManagerFactory().unwrap(SessionFactory.class).getStatistics();statistics.clear();
        var first=service.findActivePage(76,9,10000,0,2,"DAILY","price_desc");
        assertEquals(List.of("Bike 4", "Bike 3"), first.stream().map(RentalListingDto::getBikeTitle).toList());
        assertEquals(new BigDecimal("104.00"),first.get(0).getDailyPrice());
        assertEquals(1,first.get(0).getPhotos().size());assertEquals("Agency",first.get(0).getAgencyName());
        assertTrue(statistics.getPrepareStatementCount()<=3,"Only listing, photo and agency batch queries should be used");
        var second=service.findActivePage(76,9,10000,1,2,"DAILY","price_desc");
        assertEquals(List.of("Bike 2", "Bike 1"), second.stream().map(RentalListingDto::getBikeTitle).toList());
        var last=service.findActivePage(76,9,10000,2,2,"DAILY","price_desc");
        assertEquals(List.of("Bike 0"), last.stream().map(RentalListingDto::getBikeTitle).toList());
        assertTrue(service.findActivePage(76,9,10000,0,2,"HOURLY","distance").isEmpty());
        var page = service.findActivePageWithTotal(76,9,10000,10,2,"DAILY","price_desc");
        assertEquals(5L, page.get("total")); assertEquals(3L, page.get("total_pages"));
        assertTrue(((java.util.List<?>) page.get("data")).isEmpty());
        assertEquals(0L, service.findActivePageWithTotal(76,9,10000,0,2,"HOURLY","distance").get("total"));
        assertEquals(2L, service.findActivePageWithTotal(76,9,200,0,2,"DAILY","distance").get("total"));
        assertEquals(5L, service.findAgencyPageWithTotal(agency.getId(),0,2).get("total"));
        assertThrows(IllegalArgumentException.class,()->service.findActivePage(76,9,10000,0,101,"ALL","distance"));

        UUID scheduled = first.get(0).getId();
        var hours = new PickupScheduleService.Schedule("Asia/Kolkata",
                List.of(new PickupScheduleService.Window(DayOfWeek.MONDAY, "09:00", "18:00")));
        pickupSchedules.save(scheduled, owner, new PickupScheduleService.Update(hours, 0L));
        var detail = service.getListingById(scheduled, null);
        assertEquals(hours, detail.getPickupSchedule());
        assertEquals(hours, pickupSchedules.publicSchedule(scheduled).schedule());
        assertNull(service.getListingById(first.get(1).getId(), null).getPickupSchedule());
    }
}
