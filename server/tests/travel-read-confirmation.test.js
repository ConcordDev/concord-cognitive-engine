// The confirmation reader: it copies what the words say, and leaves out what they don't.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readConfirmation, datesIn, timesIn, totalIn, codeIn } from "../lib/travel/read-confirmation.js";
import { airport, country, hoursAhead, kmBetween, landingDay } from "../lib/travel/geo.js";

const today = "2027-02-01";
const read = (t) => readConfirmation(t, { today });

describe("flights", () => {
  const out = `Thank you for flying with TAP Air Portugal
Booking reference: QX7T2M

Outbound
Flight TP 210   Newark (EWR) to Lisbon (LIS)
Mon, 10 May 2027
Departs 21:55  Terminal B
Arrives 09:50
Seat 14A

Return
Flight TP 209   Lisbon (LIS) to Newark (EWR)
Mon, 17 May 2027
Departs 17:00
Arrives 19:55
Total paid: EUR 1,284.60`;
  it("reads both legs, with the right day for landing on each", () => {
    const { bookings: [a, b], how } = read(out);
    assert.equal(how, "words");
    assert.deepEqual([a.number, a.from, a.to, a.date, a.time, a.endDate, a.endTime, a.seat], ["TP 210", "EWR", "LIS", "2027-05-10", "21:55", "2027-05-11", "09:50", "14A"]);
    assert.deepEqual([b.number, b.from, b.to, b.date, b.time, b.endDate, b.endTime], ["TP 209", "LIS", "EWR", "2027-05-17", "17:00", "2027-05-17", "19:55"]);
    assert.equal(a.confirmationCode, "QX7T2M"); assert.equal(b.confirmationCode, "QX7T2M");
    assert.equal(a.provider, "TAP Air Portugal");
    assert.deepEqual([a.cost, a.currency, b.cost], [1284.6, "EUR", null], "one total is counted once");
    assert.deepEqual(a.missing, []);
  });
  it("names what isn't there", () => {
    const [b] = read("Your flight BA 178 on 3 June 2027. See you on board.").bookings;
    assert.deepEqual([b.number, b.date, b.from, b.time], ["BA 178", "2027-06-03", null, null]);
    assert.ok(["from", "to", "time", "confirmationCode"].every((k) => b.missing.includes(k)));
  });
  it("doesn't take a month, a currency or a word for an airport", () => {
    const [b] = read("Flight AA 100 JFK - LHR 12 MAR 2027 depart 6:30 pm arrive 6:25 am USD 640.00 ALL FARES").bookings;
    assert.deepEqual([b.from, b.to, b.time, b.endTime, b.endDate], ["JFK", "LHR", "18:30", "06:25", "2027-03-13"]);
  });
});

describe("everything else", () => {
  it("reads a hotel", () => {
    const [b] = read(`Your reservation is confirmed
Hotel: Casa do Largo
Address: Rua do Norte 14, Lisbon
Check-in: Tuesday, May 11, 2027 from 3:00 PM
Check-out: Friday, May 14, 2027 by 11:00 AM
Confirmation number: 4471902
Total price: €486,00`).bookings;
    assert.deepEqual([b.type, b.provider, b.address, b.date, b.time, b.endDate, b.endTime, b.confirmationCode, b.cost, b.currency], ["hotel", "Casa do Largo", "Rua do Norte 14, Lisbon", "2027-05-11", "15:00", "2027-05-14", "11:00", "4471902", 486, "EUR"]);
  });
  it("reads a hire car", () => {
    const [b] = read(`Sixt car rental
Reservation number: 9934417
Pick-up: 14 May 2027, 12:00
Pick-up location: Lisbon Airport
Drop-off: 17 May 2027, 14:30
Drop-off location: Lisbon Airport`).bookings;
    assert.deepEqual([b.type, b.provider, b.date, b.time, b.endDate, b.endTime, b.from], ["car", "Sixt", "2027-05-14", "12:00", "2027-05-17", "14:30", "Lisbon Airport"]);
  });
  it("reads a train", () => {
    const [b] = read(`Trenitalia train ticket
Roma Termini → Firenze S. M. Novella
Train 9412, coach 4
12 June 2027
Departure 09:10
Arrival 10:46
PNR: K8WZQ1`).bookings;
    assert.deepEqual([b.type, b.from, b.date, b.time, b.endDate, b.endTime, b.confirmationCode, b.number], ["rail", "Roma Termini", "2027-06-12", "09:10", "2027-06-12", "10:46", "K8WZQ1", "9412"]);
  });
  it("doesn't take an email's own styling or code for the booking", () => {
    const words = "Hotel Casa. Check-in 4 March 2027, check-out 6 March 2027. Confirmation number: H7KQ2P.", junk = "Confirmation number: WRONG9";
    for (const end of ["", " ", "\n", " x"]) for (const tag of ["style", "script"]) { const { bookings: [b] } = read(`<${tag} type="a">/* ${junk} */</${tag}${end}><p>${words}</p>`); assert.equal(b.confirmationCode, "H7KQ2P", JSON.stringify(`</${tag}${end}>`)); }
  });
  it("reads the data airlines put in their own emails before the words", () => {
    const { how, bookings: [b] } = read(`<html><script type="application/ld+json">{"@context":"http://schema.org","@type":"FlightReservation","reservationNumber":"RXJ34P","reservationFor":{"@type":"Flight","flightNumber":"110","airline":{"name":"United","iataCode":"UA"},"departureAirport":{"iataCode":"SFO"},"departureTime":"2027-03-04T20:15:00-08:00","arrivalAirport":{"iataCode":"JFK"},"arrivalTime":"2027-03-05T06:30:00-05:00"}}</script><p>Flight XX 999</p></html>`);
    assert.equal(how, "data");
    assert.deepEqual([b.provider, b.number, b.from, b.to, b.date, b.time, b.endDate, b.endTime, b.confirmationCode], ["United", "UA 110", "SFO", "JFK", "2027-03-04", "20:15", "2027-03-05", "06:30", "RXJ34P"]);
  });
  it("reads a calendar file, and moves UTC times to the clock at each airport", () => {
    const { bookings: [b] } = read("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Flight TP 210 EWR to LIS\r\nDTSTART:20270511T015500Z\r\nDTEND:20270511T085000Z\r\nDESCRIPTION:Confirmation: QX7T2M\\nSeat 14A\r\nEND:VEVENT\r\nEND:VCALENDAR");
    assert.deepEqual([b.from, b.to, b.date, b.time, b.endDate, b.endTime, b.confirmationCode], ["EWR", "LIS", "2027-05-10", "21:55", "2027-05-11", "09:50", "QX7T2M"]);
  });
  it("finds nothing in words about something else", () => {
    assert.deepEqual(read("Hi, are you free for lunch? Let me know.").bookings, []);
    assert.deepEqual(read("").bookings, []);
  });
});

describe("the small print", () => {
  it("leaves out a date that could be two days", () => {
    assert.deepEqual(datesIn("03/04/2027", today).map((d) => d.day), []);
    assert.deepEqual(datesIn("23/04/2027 and 04/23/2027", today).map((d) => d.day), ["2027-04-23", "2027-04-23"]);
    assert.deepEqual(datesIn("Sat 30 Feb 2027", today), []);
    assert.deepEqual(datesIn("on 5 January", today).map((d) => d.day), ["2028-01-05"], "a day already gone is next year's");
  });
  it("reads clock times both ways", () => assert.deepEqual(timesIn("12:05 am, 12 pm, 7:45 PM, 23:10, 14h30").map((t) => t.time), ["00:05", "12:00", "19:45", "23:10", "14:30"]));
  it("doesn't say which dollar", () => { assert.deepEqual(totalIn("Total: $1,240.00"), { cost: 1240, currency: null }); assert.deepEqual(totalIn("Total 420,50 EUR"), { cost: 420.5, currency: "EUR" }); assert.deepEqual(totalIn("no money here"), { cost: null, currency: null }); });
  it("doesn't take a word for a code", () => { assert.equal(codeIn("Booking confirmation\nThank you"), null); assert.equal(codeIn("Booking reference number: AB12CD"), "AB12CD"); });
});

describe("places and clocks", () => {
  it("knows airports, distances and countries", () => {
    assert.deepEqual([airport("Lisbon (LIS)").city, airport("jfk").tz, airport("Lisbon"), airport("ZZZ")], ["Lisbon", "America/New_York", null, null]);
    const km = kmBetween(airport("JFK"), airport("LIS")); assert.ok(km > 5350 && km < 5450, String(km));
    assert.deepEqual([country("PT").money[0].code, country("PT").calling, country("JP").drives, country("xx")], ["EUR", "+351", "left", null]);
    assert.equal(hoursAhead("Europe/Lisbon", "America/New_York", "2027-05-10"), 5);
  });
  it("lands a flight over the date line the day before", () => {
    assert.equal(landingDay({ date: "2027-05-10", time: "17:00", endTime: "11:00", a: airport("NRT"), b: airport("LAX") }), "2027-05-10");
    assert.equal(landingDay({ date: "2027-05-10", time: "00:30", endTime: "16:30", a: airport("AKL"), b: airport("HNL") }) <= "2027-05-10", true);
    assert.equal(landingDay({ date: "2027-05-10", time: "22:30", endTime: "06:10", a: airport("LAX"), b: airport("SYD") }), "2027-05-12");
  });
});
