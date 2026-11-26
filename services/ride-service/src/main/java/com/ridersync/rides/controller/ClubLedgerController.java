package com.ridersync.rides.controller;

import com.ridersync.rides.service.ClubLedgerService;
import com.ridersync.rides.service.ClubLedgerService.Ledger;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/rides/clubs/{club}/ledger")
public class ClubLedgerController {
    private final ClubLedgerService ledger;
    public ClubLedgerController(ClubLedgerService ledger) { this.ledger=ledger; }
    public record Amount(BigDecimal amountMinor) {}
    public record Proposal(UUID rideId,String label,BigDecimal amountMinor) {}

    static Long minor(BigDecimal amount) {
        if (amount==null) return null;
        try {
            return amount.longValueExact();
        } catch (ArithmeticException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Amount must be a whole number of paise.");
        }
    }
    @GetMapping
    public ResponseEntity<Ledger> list(@PathVariable UUID club,@AuthenticationPrincipal UUID actor) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ledger.ledger(club,actor));
    }
    @GetMapping(params="page")
    public ResponseEntity<Ledger> page(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,@RequestParam int page) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ledger.page(club,actor,page));
    }
    @PutMapping("/renewals/{member}/{date}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void renewal(@PathVariable UUID club,@PathVariable UUID member,@PathVariable LocalDate date,
                        @AuthenticationPrincipal UUID actor,@RequestBody Amount input) {
        ledger.renewal(club,actor,member,date,minor(input.amountMinor()),false);
    }
    @PutMapping("/renewals/{member}/{date}/confirmation")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void confirm(@PathVariable UUID club,@PathVariable UUID member,@PathVariable LocalDate date,
                        @AuthenticationPrincipal UUID actor,@RequestBody Amount input) {
        ledger.renewal(club,actor,member,date,minor(input.amountMinor()),true);
    }
    @PutMapping("/expenses/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void create(@PathVariable UUID club,@PathVariable UUID id,@AuthenticationPrincipal UUID actor,
                       @RequestBody Proposal input) {
        ledger.create(club,actor,id,new ClubLedgerService.NewExpense(input.rideId(),input.label(),minor(input.amountMinor())));
    }
    @PutMapping("/expenses/{id}/participation")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void join(@PathVariable UUID club,@PathVariable UUID id,@AuthenticationPrincipal UUID actor) {
        ledger.participate(club,actor,id,true);
    }
    @DeleteMapping("/expenses/{id}/participation")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void withdraw(@PathVariable UUID club,@PathVariable UUID id,@AuthenticationPrincipal UUID actor) {
        ledger.participate(club,actor,id,false);
    }
    @PutMapping("/expenses/{id}/close")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void close(@PathVariable UUID club,@PathVariable UUID id,@AuthenticationPrincipal UUID actor) {
        ledger.close(club,actor,id);
    }
    @GetMapping("/export")
    public ResponseEntity<?> export(@PathVariable UUID club,@AuthenticationPrincipal UUID actor,
                                    @RequestParam(defaultValue="csv") String format) {
        String csv=toCsv(ledger.ledger(club,actor));
        var result=ResponseEntity.ok().cacheControl(CacheControl.noStore());
        if("json".equals(format)) return result.body(Map.of("csv",csv));
        return result.contentType(MediaType.parseMediaType("text/csv;charset=UTF-8"))
            .header(HttpHeaders.CONTENT_DISPOSITION,"attachment; filename=club-ledger.csv").body(csv);
    }

    static String toCsv(Ledger view) {
        StringBuilder out=new StringBuilder("type,trip,description,rider,due_date,currency,amount_minor,status,confirmed_at,confirmed_by\r\n");
        for(var r:view.renewals()) row(out,"Renewal","","Membership dues",r.memberName(),r.dueDate(),"INR",r.amountMinor(),
                r.confirmedAt()==null?"Due":"Confirmed",r.confirmedAt(),r.confirmedBy());
        var trips=view.trips().stream().collect(Collectors.toMap(ClubLedgerService.Trip::rideId,Function.identity()));
        for(var e:view.expenses()) {
            String trip=trips.get(e.rideId()).title(), status=e.closedAt()==null?"Open":"Final";
            row(out,"Expense",trip,e.label(),"","","INR",e.amountMinor(),status,"","");
            for(var s:e.shares()) row(out,"Share",trip,e.label(),s.memberName(),"","INR",s.amountMinor(),status,"","");
        }
        return out.toString();
    }
    private static void row(StringBuilder out,Object... values) {
        for(int i=0;i<values.length;i++) {
            if(i>0) out.append(',');
            String value=values[i]==null?"":values[i].toString();
            String stripped=value.stripLeading();
            if(!stripped.isEmpty() && "=+-@".indexOf(stripped.charAt(0))>=0) value="'"+value;
            out.append('"').append(value.replace("\"","\"\"")).append('"');
        }
        out.append("\r\n");
    }
}
