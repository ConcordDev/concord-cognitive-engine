/**
 * What each app holds when it's photographed for its share card
 * (capture-app-screens.mjs): made-up work, saved through the app's own actions
 * in a throwaway account. An app listed here has a finished screen; one that
 * isn't listed shows its icon large until its screen is ready.
 *
 * fill(act, keep)  saves the records: act(domain, action, input) runs an action,
 *             keep(domain, record) saves a plain record; both return the result
 * at          where to open it, if not the app's front page (may use what fill returned)
 * go(page)    what to press before the picture is taken
 */
const day = (ahead) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10);
const NOW = { tz: 'America/Chicago', today: day(0) };
const each = async (rows, save) => { const out = []; for (const [i, row] of rows.entries()) out.push(await save(row, i)); return out; };

export const SAMPLES = {
  trades: {
    async fill(act) {
      const { customer } = await act('trades', 'customer-upsert', { name: 'Lee Henderson' });
      const { quote } = await act('trades', 'quotes-create', { customerId: customer.id, title: 'Kitchen refit', lineItems: [{ desc: 'Take out old units', qty: 6, unitPrice: 65 }, { desc: 'Fit base units', qty: 8, unitPrice: 140 }, { desc: 'Worktop, oak', qty: 1, unitPrice: 720 }, { desc: 'Sink and taps', qty: 1, unitPrice: 310 }] });
      return quote;
    },
  },
  projects: {
    at: (made) => `/lenses/projects?project=${made.id}`,
    async fill(act) {
      const { project } = await act('projects', 'project-create', { name: 'Greenhouse', description: 'Build it before the seeds go in', targetDate: day(40) });
      const tasks = await each([['Clear and level the ground', 2], ['Order glass panels', 5], ['Pour the base', 9], ['Put up the frame', 16], ['Fit the door and vents', 21], ['Run water to the bench', 25]], ([title, due]) => act('projects', 'task-create', { projectId: project.id, title, dueDate: day(due) }));
      await each([[0, 'done'], [1, 'in_progress'], [2, 'in_progress']], ([i, status]) => act('projects', 'task-update', { id: tasks[i].task.id, status }));
      return project;
    },
  },
  research: {
    async fill(act) {
      await act('research', 'note-create', { title: 'Reading list', body: 'Start with the clay study.' });
      const { note } = await act('research', 'note-create', { title: 'Why oak lasts in wet ground', body: 'Oak heartwood keeps its strength in clay far longer than pine. The tannins slow the fungi that cause most rot.\n\nStill open:\n\n- Does the soil’s pH change how long it lasts?\n- How much does the post’s shape matter?\n\nNext: compare the two field trials and write down where they disagree.' });
      return note;
    },
    at: (note) => `/lenses/research?tab=notes&note=${note.id}`,
  },
  lab: {
    async fill(act) {
      const { protocol } = await act('lab', 'protocol-create', { name: 'Soil pH, three beds', description: 'Same day, same meter, one sample from each bed.', steps: [{ text: 'Weigh 10 g of dry soil from each bed' }, { text: 'Add 25 ml of distilled water and stir for one minute' }, { text: 'Let it stand for 30 minutes' }, { text: 'Read the pH and write it down' }] });
      await act('lab', 'protocol-create', { name: 'Seed germination count', description: 'Fifty seeds on damp paper.', steps: [{ text: 'Lay out the seeds' }, { text: 'Count sprouts each morning' }] });
      await act('lab', 'protocol-run', { id: protocol.id });
    },
  },
  calendar: {
    fill: (act) => each([['Plant the garlic', -8, 15, 1], ['Choir practice', -5, 23, 2], ['Dentist', -2, 16, 1], ['Dinner with Sam', 1, 23, 2], ['Site visit', 4, 15, 1], ['Choir practice', 2, 23, 2], ['Pick up timber', -6, 18, 1], ['Book club', 6, 22, 2], ['Train to Leeds', -12, 14, 3]],
      ([title, ahead, hour, long]) => act('calendar', 'events-create', { title, start: `${day(ahead)}T${hour}:00:00.000Z`, end: new Date(Date.parse(`${day(ahead)}T${hour}:00:00.000Z`) + long * 3_600_000).toISOString() })),
  },
  accounting: {
    async fill(act) {
      await each([['acct_6000', 240, 'Tool Shop', 'Table saw blade', -9], ['acct_6000', 64.2, 'Timber Yard', 'Oak offcuts', -6], ['acct_6200', 80, 'City Power', 'Workshop power', -4], ['acct_6000', 18.75, 'Hardware Lane', 'Screws and glue', -2]], ([accountId, amount, vendor, memo, on]) => act('accounting', 'expenses-create', { accountId, amount, vendor, memo, date: day(on) }));
      await act('accounting', 'invoice-create', { customerName: 'Sam Ortiz', total: 860 });
    },
  },
  insurance: {
    async fill(act) {
      const { policy } = await act('insurance', 'policy-add', { carrier: 'Acme Mutual', policyNumber: 'HO-1', kind: 'home', annualPremium: 1200, effectiveDate: day(-300), renewalDate: day(65) });
      await act('insurance', 'policy-add', { carrier: 'Northway', policyNumber: 'AU-77', kind: 'auto', annualPremium: 940, effectiveDate: day(-200), renewalDate: day(165) });
      await act('insurance', 'claim-file', { policyId: policy.id, carrier: 'Acme Mutual', description: 'Hail broke the shed window', incidentDate: day(-3) });
      await act('insurance', 'asset-add', { name: 'Camera', kind: 'electronics', value: 900 });
    },
  },
  realestate: {
    fill: (act) => each([['Mill Cottage', '4 Mill Lane', 325000, 3, 'Stone, by the river.'], ['The Old Bakery', '18 High Street', 289000, 2, 'Two floors over a shop.'], ['Hill View', '7 Orchard Rise', 410000, 4, 'Garden faces south.']], ([title, address, price, beds, description]) => act('realestate', 'place-record', { title, address, price, beds, yearlyTax: 2100, description })),
  },
  marketing: {
    fill: (act) => each([['Spring open day', 'Get neighbours to visit'], ['Pottery classes', 'Fill the Tuesday class']], ([name, goal]) => act('marketing', 'board-campaign-create', { name, goal })),
  },
  // Crypto is left out on purpose: its screen is live prices, and a public picture of a price or a gain would be out of date the next day.
  bounties: {
    fill: (act) => each([['Draw a shop sign', 'A hand-painted sign for the front window.', 'design', 20], ['Fix the search box', 'It forgets what you typed when you go back.', 'code', 12], ['Record a short theme', 'Thirty seconds, piano and strings.', 'music', 30]], ([title, brief, kind, due]) => act('bounties', 'board-create', { title, brief, kind, due: day(due), ...NOW })),
  },
  food: {
    async fill(act) {
      await each([['Lemon chicken with greens', 'Dinner', 4, 15, 40], ['Tomato and lentil soup', 'Dinner', 6, 10, 35], ['Oat pancakes', 'Breakfast', 3, 5, 15]], ([title, slot, servings, prepMin, cookMin]) => act('food', 'recipe-add', { title, slot, servings, prepMin, cookMin, ingredients: ['2 lemons', '1 onion', '3 cloves garlic', '1 tin tomatoes'], steps: ['Heat the oven.', 'Chop everything.', 'Cook until done.'] }));
      await each([['Lemons', 3], ['Garlic', 5], ['Lentils', 1], ['Oats', 1]], ([itemName, qty], i) => act('food', 'pantry-add', { itemName, qty, expirationDate: day(3 + i) }));
    },
  },
  restaurant: {
    async fill(act) {
      // The night is the one on the browser's own calendar, which can be a day behind UTC.
      const night = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
      const food = (action, input = {}) => act('food', `pass-${action}`, { ...input, today: night });
      await food('settings-save', { name: 'Marlow Street Kitchen', currency: 'USD', turnMinutes: 90 });
      const tables = await each([['1', 2], ['2', 2], ['3', 4], ['4', 4], ['5', 6], ['6', 8], ['7', 2], ['8', 4]], ([label, seats]) => food('table-save', { label, seats, section: 'Main room' }));
      await each([['Okafor', 4, '17:30', 2, 'seated'], ['Lindqvist', 2, '19:00', 0, 'accepted'], ['Reyes', 6, '19:30', 4, ''], ['Haddad', 2, '20:15', 1, 'accepted'], ['Moreau', 7, '18:00', 5, 'accepted'], ['Castellan', 4, '19:30', 2, 'accepted'], ['Whitlock', 3, '18:30', 7, 'accepted'], ['Abara', 4, '20:30', 7, 'accepted'], ['Sorensen', 2, '21:00', 0, 'accepted']], async ([guest, partySize, time, at, to]) => {
        const { booking } = await food('booking-create', { guest, partySize, time, date: night, tableId: tables[at].table.id });
        for (const next of to === 'seated' ? ['accepted', 'seated'] : to ? [to] : []) await food('booking-transition', { bookingId: booking.id, to: next });
      });
      const { supplier } = await food('supplier-save', { name: 'Hudson Produce' });
      await food('stock-save', { name: 'Butter', qty: 6, unit: 'kg', par: 8, caseSize: 5, costPerUnit: 9, supplierId: supplier.id });
      await food('po-generate');
      await food('dish-save', { name: 'Roast chicken, lemon jus', price: 26, section: 'Mains', allergens: ['milk'], allergenStatus: 'declared', lines: [{ name: 'Half chicken', qty: 1, unit: 'ea', costPerUnit: 5.2 }] });
      await food('dish-save', { name: 'Skirt steak, chimichurri', price: 34, section: 'Mains', allergenStatus: 'none-declared', lines: [{ name: 'Skirt steak', qty: 0.28, unit: 'kg', costPerUnit: 31, yieldPct: 80 }] });
      const { prepList } = await food('prep-save', { date: night, covers: 40, tasks: [{ name: 'Portion chicken', station: 'Hot line', qtyPerCover: 0.4, unit: 'ea' }, { name: 'Pick herbs', station: 'Larder' }] });
      await food('prep-toggle', { prepId: prepList.id, taskIndex: 0, done: true });
    },
  },
  travel: {
    async fill(act) {
      const go = (action, input = {}) => act('travel', `trunk-${action}`, input), pin = (label, lat, lng) => ({ label, lat, lng, country: 'PT' });
      const { trip } = await go('trip-save', { name: 'Lisbon and Sintra', destination: 'Lisbon', startDate: day(12), endDate: day(17), travelers: 2, currency: 'EUR', place: pin('Lisbon, Portugal', 38.7223, -9.1393) });
      await each([
        { type: 'flight', provider: 'Meridian Air', number: 'MD 210', from: 'EWR', to: 'LIS', date: day(12), time: '21:55', endTime: '09:50', confirmationCode: 'QX7T2M', cost: 1284.6 },
        { type: 'hotel', provider: 'Casa do Largo', date: day(13), time: '15:00', endDate: day(15), confirmationCode: '4471902', cost: 412, place: pin('Lisbon', 38.7119, -9.1438) },
        { type: 'rail', provider: 'Rossio line', from: 'Rossio', to: 'Sintra', date: day(15), time: '11:41', endTime: '12:20', confirmationCode: 'RS-20418', cost: 9.6 },
        { type: 'hotel', provider: 'Quinta das Camélias', date: day(15), endDate: day(17), confirmationCode: 'QC8841', cost: 138, place: pin('Sintra', 38.7967, -9.3906) },
        { type: 'flight', provider: 'Meridian Air', number: 'MD 209', from: 'LIS', to: 'EWR', date: day(17), time: '17:00', endTime: '19:55', confirmationCode: 'QX7T2M' },
      ], (b) => go('booking-save', { tripId: trip.id, ...b }));
      await each([['Walk the Alfama', 13, '17:30'], ['Belém before the queues', 14, '09:30'], ['Pena Palace', 16, '10:00']], ([title, n, time]) => go('day-add', { tripId: trip.id, title, day: day(n), time }));
    },
  },
  events: {
    async fill(act) {
      const go = (action, input = {}) => act('events', `box-${action}`, input);
      const { event } = await go('event-save', { name: 'The Lantern Supper', kind: 'party', day: day(9), start: '18:30', end: '23:00', venue: 'The Old Glasshouse', places: 48, host: 'Rowan and Tess' }), eventId = event.id;
      await go('design-save', { eventId, theme: 'marquee', layout: 'letter-board', line: 'One long evening under glass', meals: ['Squash and sage', 'Trout'] });
      await each([['Amara Osei', 2], ['Ben Achterberg', 1], ['Carys Lloyd', 4], ['Dev Raman', 2], ['Elif Demir', 3], ['Hana Mori', 2], ['Ivo Petrov', 5]], ([name, size], i) => go('guest-save', { eventId, name, size, reply: 'yes', people: Array.from({ length: size }, (_, n) => ({ name: n ? '' : name, meal: ['Squash and sage', 'Trout'][(n + i) % 2] })) }));
      await go('guest-save', { eventId, name: 'Jo Whitlock', reply: 'waiting' }); await go('table-save', { eventId, count: 3, seats: 8 }); await go('seat-all', { eventId }); await go('publish', { eventId });
    },
  },
  fitness: {
    async fill(act) {
      const go = (action, input = {}) => act('fitness', `floor-${action}`, input), SQ = 'Barbell_Squat', BP = 'Barbell_Bench_Press_-_Medium_Grip', RW = 'Bent_Over_Barbell_Row';
      await go('settings-save', { unit: 'kg', dist: 'km' });
      const { routine } = await go('routine-save', { name: 'Squat day', lifts: [{ ex: SQ, sets: 3, lo: 5, hi: 5, rest: 180 }, { ex: BP, sets: 3, lo: 5, hi: 8, rest: 150 }, { ex: RW, sets: 3, lo: 6, hi: 10, rest: 120 }] });
      const past = [30, 23, 16, 9, 2].map((ago, i) => ({ start: `${day(-ago)}T18:00:00Z`, minutes: 55, name: 'Squat day', lifts: [['Barbell Squat', 80 + i * 5], ['Barbell Bench Press', 55 + i * 2.5], ['Bent Over Barbell Row', 45 + i * 2.5]].map(([name, weight]) => ({ name, sets: [5, 5, 5].map((reps) => ({ weight, reps })) })) }));
      await go('sessions-import', { from: 'sample', unit: 'kg', sessions: past });
      const { session } = await go('start', { routineId: routine.id });
      for (const [weight, kind] of [[60, 'warmup'], [100, 'work']]) await go('set-save', { liftId: session.lifts[0].id, weight, reps: 5, kind });
    },
    go: (page) => page.getByRole('button', { name: 'Lift' }).first().click(),
  },
  hr: {
    async fill(act) {
      const team = await each([['Ana Reyes', 'Workshop lead', 'Workshop'], ['Tom Beck', 'Joiner', 'Workshop'], ['Priya Nair', 'Front desk', 'Shop'], ['Joe Ellis', 'Delivery', 'Shop'], ['Mei Chen', 'Finisher', 'Workshop'], ['Sam Ortiz', 'Apprentice', 'Workshop']], ([name, title, department], i) => act('hr', 'employee-add', { name, title, department, payType: 'hourly', hourlyRate: 21 + i, hireDate: day(-200) }));
      await each(team.slice(0, 4), (r) => act('hr', 'clock-in', { employeeId: r.employee?.id }));
    },
  },
  engineering: { go: async (page) => { await page.getByText('Try it with an example').click(); await page.getByRole('button', { name: /^Run check/ }).click(); await page.waitForTimeout(3500); } },
  carbon: {
    fill: (act) => each([['electricity_kwh_us_avg', 1900, -20], ['electricity_kwh_us_avg', 2300, -51], ['natural_gas_therm', 90, -82], ['gasoline_gallon', 70, -112], ['air_travel_medium_haul_passenger_mile', 2400, -150], ['electricity_kwh_us_avg', 1700, -200]], ([factorKey, amount, on]) => act('environment', 'activities-log', { factorKey, amount, date: day(on), evidenceSource: 'Invoice' })),
  },
  board: {
    async fill(act) {
      const { board } = await act('board', 'board-create', { name: 'Village fair' });
      const [todo, doing, done] = board.columns;
      await each([[todo, 'Book the marquee', 9], [todo, 'Ask three bakers', 12], [todo, 'Print the map', 20], [doing, 'Poster artwork', 4], [doing, 'Stall list', 6], [done, 'Pick the date', -6], [done, 'Hire the field', -3]], ([column, title, due]) => act('board', 'card-create', { boardId: board.id, columnId: column.id, title, dueDate: day(due) }));
      return board;
    },
    go: (page) => page.getByText('Village fair').first().click(),
  },
  retail: {
    fill: (act) => each([['HON-1', 'Wildflower honey', 9.5, 24], ['JAM-2', 'Plum jam', 5, 18], ['CAN-3', 'Beeswax candle', 7, 30], ['SOA-4', 'Oat soap', 4.5, 40], ['TEA-5', 'Mint tea', 6, 12], ['BRD-6', 'Rye loaf', 4, 9]], ([sku, name, price, stock]) => act('retail', 'product-upsert', { sku, name, price, stock })),
  },
  finance: {
    async fill(act) {
      await each([['Everyday', 'checking', 2140], ['Savings', 'savings', 6800]], ([name, kind, balance]) => act('finance', 'accounts-link', { name, institution: 'Harbour Bank', kind, balance, ...NOW }));
      await each([['Groceries', 420], ['Dining', 120], ['Transportation', 90], ['Bills', 640], ['Shopping', 150], ['Health', 60]], ([category, monthlyTarget]) => act('finance', 'envelopes-create', { category, monthlyTarget }));
      await each([['Corner market', -86.4, 'Groceries', -2], ['Farm shop', -131, 'Groceries', -9], ['Noodle bar', -34.5, 'Dining', -4], ['Bus pass', -45, 'Transportation', -12], ['Rain boots', -62, 'Shopping', -7]], ([merchant, amount, category, on]) => act('finance', 'transactions-ingest', { merchant, description: merchant, amount, category, date: day(on), ...NOW }));
    },
  },
  studio: { go: async (page) => { await page.getByText('Demo song: Night Drive').click(); await page.waitForTimeout(6000); } },
  chat: {},
  concord: {
    at: '/hub',
    async fill(act) {
      const { project } = await act('projects', 'project-create', { name: 'Kitchen refit', targetDate: day(30) });
      await each([['Measure the wall', 0], ['Order the oak', 3], ['Fit the units', 12]], ([title, due]) => act('projects', 'task-create', { projectId: project.id, title, dueDate: day(due) }));
    },
  },
  conkay: {},
  environment: {
    wait: 9000,
    async fill(act, keep) {
      const places = await each([['Half Dome trail', 'rocks', 37.746, -119.533], ['Mirror Lake', 'air-water', 37.749, -119.55], ['Tuolumne Grove', 'woods', 37.771, -119.807]], ([title, kit, lat, lon]) => keep('environment', { type: 'Site', title, data: { name: title, kit, lat, lon } }));
      const id = (places[2].artifact ?? places[2]).id;
      await keep('environment', { type: 'EnvironmentalSample', title: `Tuolumne Grove, ${day(-1)}`, data: { kind: 'field-visit', placeId: id, placeName: 'Tuolumne Grove', kit: 'woods', date: day(-1), notes: 'New cones on the big sequoia. Path dry.', clientKey: 'one' } });
    },
  },
};
