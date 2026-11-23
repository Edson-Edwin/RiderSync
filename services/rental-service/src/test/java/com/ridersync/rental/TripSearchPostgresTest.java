package com.ridersync.rental;

import com.ridersync.rental.domain.*;
import com.ridersync.rental.dto.BookingRequest;
import com.ridersync.rental.dto.RentalListingDto;
import com.ridersync.rental.dto.TripQuote;
import com.ridersync.rental.repository.*;
import com.ridersync.rental.service.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.Properties;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.Mockito.*;

class TripSearchPostgresTest {
    private final UUID owner = UUID.randomUUID();
    private final UUID motorcycle = UUID.randomUUID();
    private final UUID agency = UUID.randomUUID();
    private final Instant start = Instant.parse("2031-11-01T06:00:00Z");
    private final Instant end = start.plusSeconds(25*3600).plusNanos(1000);
    private final Clock clock = Clock.fixed(start.minusSeconds(7200),ZoneOffset.UTC);
    private final RentalListingRepository listings = mock(RentalListingRepository.class);
    private JdbcTemplate db;
    private RentalTripSearch search;

    @Test
    void ranksDistinctAvailableMotorcyclesByActualPriceAndRechecksAtBooking() throws Exception {
        String url = System.getenv("TRIP_SEARCH_TEST_JDBC_URL");
        assumeTrue(url!=null && !url.isBlank(),"Provide a dedicated empty PostgreSQL database.");
        var source = new DriverManagerDataSource(url,System.getenv("PGUSER"),System.getenv("PGPASSWORD"));
        var properties = new Properties();
        properties.setProperty("currentSchema","rental_schema,public");
        source.setConnectionProperties(properties);
        db = new JdbcTemplate(source);
        db.execute("CREATE SCHEMA rental_schema");
        try {
            installSchema();
            var listingService = new RentalListingService(listings,mock(AgencyRepository.class),
                    mock(RentalListingPhotoRepository.class),mock(OutboxEventRepository.class),mock(PickupScheduleService.class));
            search = new RentalTripSearch(db,listingService,clock);
            when(listings.findAllById(any())).thenAnswer(call -> {
                List<UUID> ids=call.getArgument(0);
                return ids.stream().map(this::listing).toList();
            });
            when(listings.findForUpdate(any())).thenAnswer(call -> Optional.of(listing(call.getArgument(0))));
            db.update("INSERT INTO rental_schema.agencies VALUES(?,NULL)",agency);
            UUID expensiveAlias=offer(owner,motorcycle,0.001,null,"60",null);
            UUID cheapAlias=offer(owner,motorcycle,0.008,"3.25","90","84.50");
            UUID cheapUnit=offer(owner,UUID.randomUUID(),0.003,"1",null,null);
            UUID differentOwner=offer(UUID.randomUUID(),motorcycle,0.002,"2",null,null);
            UUID independentA=offer(owner,new UUID(0,0),0.005,null,"29",null);
            UUID independentB=offer(owner,new UUID(0,0),0.006,null,null,"60");
            offer(owner,UUID.randomUUID(),0.001,"99999999.99",null,null);
            UUID blocked=offer(owner,UUID.randomUUID(),0.001,"0.5",null,null);
            block(blocked);
            UUID taken=offer(owner,UUID.randomUUID(),0.001,"0.2",null,null);
            occupy(taken,start,end,"CONFIRMED");
            occupy(cheapUnit,start,end,"CANCELLED");
            occupy(cheapAlias,end,end.plusSeconds(1),"PENDING"); // Adjacent to the requested interval.
            var route = new com.ridersync.rental.controller.RentalListingController(listingService,search);
            assertThrows(IllegalArgumentException.class,()->route.getNearbyListings(0,0,0,0,3,"ALL","price_asc",true,"",""));
            assertThrows(IllegalArgumentException.class,()->route.getNearbyListings(0,0,0,0,3,"ALL","price_asc",true,"2031-11-01T06:00",end.toString()));
            assertThrows(IllegalArgumentException.class,()->route.getNearbyListings(0,0,0,0,3,"ALL","price_asc",true,start.toString(),null));
            var first = (RentalTripSearch.Page) route.getNearbyListings(0,0,0,0,3,"ALL","price_asc",true,
                    start.atOffset(java.time.ZoneOffset.ofHoursMinutes(5,30)).toString(),end.toString()).getBody();
            assertNotNull(first);
            assertEquals(5,first.total()); assertEquals(2,first.totalPages());
            assertEquals(List.of(cheapUnit,differentOwner,independentA),ids(first));
            var second = page("ALL","price_asc",1,3);
            assertEquals(List.of(independentB,cheapAlias),ids(second));
            TripQuote reviewed=second.data().getLast().getTripQuote();
            assertEquals(PricingUnit.HOURLY,reviewed.pricingUnit(),"equal trip totals choose the shorter billing unit consistently");
            assertEquals(26,reviewed.billableUnits());
            assertEquals(0,new BigDecimal("84.50").compareTo(reviewed.totalAmount()));
            assertEquals(cheapAlias,ids(page("ALL","price_desc",0,1)).getFirst());
            assertEquals(differentOwner,ids(page("ALL","distance",0,1)).getFirst(),"winning offer location determines distance");
            assertEquals(List.of(independentA,expensiveAlias),ids(page("DAILY","price_asc",0,10)));
            assertEquals(2,page("DAILY","price_asc",0,10).data().getLast().getTripQuote().billableUnits());
            var emptyPage=page("ALL","price_asc",10,2);
            assertTrue(emptyPage.data().isEmpty());assertEquals(5,emptyPage.total());
            assertEquals(List.of(expensiveAlias),ids(search.find(0,0,150,0,10,"ALL","price_asc",start,end)));
            assertThrows(IllegalArgumentException.class,()->search.find(0,0,0,0,10,"ALL","price_asc",start,null));
            assertThrows(IllegalArgumentException.class,()->search.find(0,0,0,0,10,"ALL","price_asc",clock.instant(),end));

            // A new cheaper eligible rate must be reviewed, even if the old hourly quote itself still matches.
            var bookings=mock(BookingRepository.class);
            when(bookings.saveAndFlush(any())).thenAnswer(call -> {
                Booking b=call.getArgument(0);
                b.setId(occupy(b.getListing().getId(),b.getRentalPeriod().lower().toInstant(),
                        b.getRentalPeriod().upper().toInstant(),b.getStatus().name()));
                return b;
            });
            var checkout=new BookingService(bookings,listings,mock(OutboxEventRepository.class),clock);
            var request=new BookingRequest();
            request.setListingId(cheapAlias);
            request.setPricingUnit(reviewed.pricingUnit());
            request.setStartTime(start.atZone(ZoneOffset.UTC)); request.setEndTime(end.atZone(ZoneOffset.UTC));
            request.setReviewedQuote(new BookingRequest.ReviewedQuote("INR",reviewed.unitPrice(),reviewed.totalAmount(),"ALL"));
            db.update("UPDATE rental_schema.rental_listings SET monthly_price=40 WHERE id=?",cheapAlias);
            var changed=assertThrows(BookingQuoteChangedException.class,()->checkout.createBooking(request,UUID.randomUUID(),null));
            assertEquals(PricingUnit.MONTHLY,changed.getCurrentQuote().pricingUnit());
            assertEquals(0,new BigDecimal("40").compareTo(changed.getCurrentQuote().totalAmount()));
            verify(bookings,never()).saveAndFlush(any());
            // Booking a deliberately chosen tier is supported. However a new owner block takes precedence for all aliases.
            request.setReviewedQuote(new BookingRequest.ReviewedQuote("INR",reviewed.unitPrice(),reviewed.totalAmount(),"HOURLY"));
            block(expensiveAlias);
            assertThrows(DataIntegrityViolationException.class,()->checkout.createBooking(request,UUID.randomUUID(),null));
            assertFalse(ids(page("ALL","price_asc",0,10)).contains(cheapAlias));
            db.update("""
                    INSERT INTO rental_schema.fleet_pickup_schedules(owner_user_id,unit_key,time_zone,windows,revision)
                    SELECT owner_user_id,rental_schema.fleet_unit_key(id,motorcycle_id),'Asia/Kolkata',?::jsonb,1
                    FROM rental_schema.rental_listings WHERE id=?
                    """, """
                    [{"day":"%s","open":"19:00","close":"20:00"}]
                    """.formatted(start.atZone(ZoneOffset.UTC).getDayOfWeek()), cheapUnit);
            var afterHours = page("ALL","price_asc",0,10);
            assertEquals(3,afterHours.total(),"out-of-hours bikes must be filtered before paging and count");
            assertFalse(ids(afterHours).contains(cheapUnit));
            when(listings.pickupScheduleProblem(eq(cheapUnit),any(),any())).thenAnswer(invocation ->
                    Optional.ofNullable(db.queryForObject("SELECT rental_schema.pickup_schedule_problem(?,?,?)",String.class,
                            cheapUnit,Timestamp.from(start),Timestamp.from(end))));
            request.setListingId(cheapUnit);
            assertEquals("startTime",assertThrows(BookingFieldException.class,
                    ()->checkout.createBooking(request,UUID.randomUUID(),null)).getField());
        } finally {
            db.execute("DROP SCHEMA rental_schema CASCADE");
        }
    }

    private static List<UUID> ids(RentalTripSearch.Page page) {
        return page.data().stream().map(RentalListingDto::getId).toList();
    }
    private RentalTripSearch.Page page(String pricing,String sort,int page,int limit) {
        return search.find(0,0,0,page,limit,pricing,sort,start,end);
    }
    private UUID offer(UUID who,UUID garage,double lon,String hour,String day,String month) {
        UUID id=UUID.randomUUID();
        db.update("""
                INSERT INTO rental_schema.rental_listings(id,owner_user_id,motorcycle_id,agency_id,status,listing_type,location,
                    hourly_price,daily_price,monthly_price) VALUES(?,?,?,?,'ACTIVE','AGENCY',ST_SetSRID(ST_MakePoint(?,0),4326)::geography,
                    ?::numeric,?::numeric,?::numeric)
                """,id,who,garage,agency,lon,hour,day,month);
        return id;
    }
    private RentalListing listing(UUID id) {
        return db.queryForObject("""
                SELECT hourly_price,daily_price,monthly_price,owner_user_id,motorcycle_id
                FROM rental_schema.rental_listings WHERE id=?
                """,(rs,row)->{
                    var bike=new RentalListing();
                    bike.setId(id);bike.setStatus(ListingStatus.ACTIVE);bike.setListingType(ListingType.AGENCY);
                    bike.setHourlyPrice(rs.getBigDecimal(1));bike.setDailyPrice(rs.getBigDecimal(2));bike.setMonthlyPrice(rs.getBigDecimal(3));
                    bike.setOwnerUserId(rs.getObject(4,UUID.class));bike.setMotorcycleId(rs.getObject(5,UUID.class));
                    bike.setBikeTitle("Classic");return bike;
                },id);
    }
    private void block(UUID listing) {
        db.update("""
                INSERT INTO rental_schema.fleet_blocks(listing_id,id,owner_user_id,kind,note,period,revision)
                VALUES(?,?,?,'MAINTENANCE','Private reason',tstzrange(?,?,'[)'),1)
                """,listing,UUID.randomUUID(),owner,Timestamp.from(start),Timestamp.from(end));
    }
    private UUID occupy(UUID listing,Instant from,Instant to,String state) {
        UUID id=UUID.randomUUID();
        db.update("INSERT INTO rental_schema.bookings(id,listing_id,rental_period,status) VALUES(?,?,tstzrange(?,?,'[)'),?)",
                id,listing,Timestamp.from(from),Timestamp.from(to),state);
        return id;
    }
    private void installSchema() throws Exception {
        db.execute("CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public");
        if (Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT FROM pg_available_extensions WHERE name='postgis')",Boolean.class))) {
            db.execute("CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public");
        } else {
            // Stock-PostgreSQL fixture for a local run without PostGIS. Actual range indexes, exclusion,
            // pricing, availability functions, transactions and ordering below all use production SQL.
            db.execute("""
                    CREATE DOMAIN rental_schema.geography AS point;
                    CREATE FUNCTION rental_schema.st_makepoint(double precision,double precision) RETURNS point LANGUAGE sql IMMUTABLE AS 'SELECT point($1,$2)';
                    CREATE FUNCTION rental_schema.st_setsrid(point,integer) RETURNS point LANGUAGE sql IMMUTABLE AS 'SELECT $1';
                    CREATE FUNCTION rental_schema.st_dwithin(point,point,double precision) RETURNS boolean LANGUAGE sql IMMUTABLE AS 'SELECT ($1 <-> $2)*111000 <= $3';
                    """);
        }
        db.execute("""
                CREATE TABLE rental_schema.agencies(id uuid PRIMARY KEY,deleted_at timestamptz);
                CREATE TABLE rental_schema.rental_listings(id uuid PRIMARY KEY,owner_user_id uuid,motorcycle_id uuid,agency_id uuid,
                    status text,listing_type text,location geography,hourly_price numeric(10,2),daily_price numeric(10,2),monthly_price numeric(10,2));
                CREATE TABLE rental_schema.bookings(id uuid PRIMARY KEY,listing_id uuid,rental_period tstzrange,status text);
                """);
        for (String migration : List.of("V17__fleet_availability.sql", "V21__fleet_pickup_schedules.sql")) {
            try (var sql=getClass().getResourceAsStream("/db/migration/"+migration)) {
                assertNotNull(sql);
                db.execute(new String(sql.readAllBytes(),StandardCharsets.UTF_8));
            }
        }
    }
}
