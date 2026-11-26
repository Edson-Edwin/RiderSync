CREATE INDEX event_ticket_owner_history ON event_tickets(user_id,(COALESCE(purchase_date,'-infinity')) DESC,id DESC);
