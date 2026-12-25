// The kinds of event, with the rows each one usually starts from. Everything here
// is a starting point the host edits: no names, prices or places are made up.
// `show` rows are [minutes from the start, minutes long, what, backstage only].
export const KINDS = {
  wedding: { name: "Wedding", theme: "garden", layout: "photo-top", plusOnes: 1, askAccess: true, line: "Together with their families", show: [[-60, 60, "Suppliers finish setting up", true], [0, 30, "Guests arrive"], [30, 30, "Ceremony"], [60, 75, "Drinks"], [135, 105, "Dinner"], [240, 30, "Speeches"], [270, 150, "Dancing"]], tasks: ["Confirm the final numbers with the caterer", "Send the running order to the suppliers", "Print the table plan"] },
  party: { name: "Party", theme: "confetti", layout: "split", plusOnes: 2, line: "You're invited", show: [[-45, 45, "Set up", true], [0, 60, "Doors"], [60, 15, "Cake"], [75, 105, "Music"]], tasks: ["Tell the neighbours", "Buy the food and drink"] },
  gig: { name: "Gig", theme: "poster", layout: "letter-board", plusOnes: 1, line: "Live", show: [[-180, 60, "Load in", true], [-120, 60, "Soundcheck", true], [0, 45, "Doors"], [45, 35, "Support"], [80, 20, "Changeover", true], [100, 75, "Main set"]], tasks: ["Send the venue the tech list", "Agree the guest list with the bands"] },
  theatre: { name: "Theatre", theme: "marquee", layout: "letter-board", plusOnes: 3, askAccess: true, line: "Curtain up", show: [[-35, 5, "The half", true], [-30, 30, "House opens"], [0, 60, "Act one"], [60, 20, "Interval"], [80, 60, "Act two"]], tasks: ["Print the programmes", "Check the front of house rota"] },
  conference: { name: "Conference", theme: "clean", layout: "split", plusOnes: 0, askAccess: true, line: "A day of talks", show: [[0, 45, "Registration and coffee"], [45, 45, "Opening talk"], [90, 60, "First session"], [150, 60, "Lunch"], [210, 90, "Second session"], [300, 60, "Drinks"]], tasks: ["Collect the speakers' slides", "Print the badges", "Test the microphones"] },
  workshop: { name: "Workshop", theme: "clean", layout: "ticket-stub", plusOnes: 0, askAccess: true, line: "Learn by doing", show: [[-30, 30, "Lay out the materials", true], [0, 15, "Welcome"], [15, 60, "First half"], [75, 15, "Break"], [90, 60, "Second half"]], tasks: ["Count the materials", "Tell people what to bring"] },
  sports: { name: "Match", theme: "poster", layout: "ticket-stub", plusOnes: 4, line: "Come and watch", show: [[-60, 45, "Warm up", true], [0, 45, "First half"], [45, 15, "Half time"], [60, 45, "Second half"]], tasks: ["Confirm the officials", "Check the first aid kit"] },
  market: { name: "Market or fair", theme: "awning", layout: "photo-top", plusOnes: 6, line: "Everyone welcome", show: [[-120, 120, "Stalls set up", true], [0, 300, "Open"], [300, 60, "Stalls pack down", true]], tasks: ["Send stallholders the site plan", "Arrange the bins"] },
  custom: { name: "Something else", theme: "plain", layout: "ticket-stub", plusOnes: 1, line: "", show: [], tasks: [] },
};
export const THEMES = ["garden", "confetti", "poster", "marquee", "clean", "awning", "plain"];
export const LAYOUTS = ["photo-top", "split", "ticket-stub", "letter-board"];
export const PAIRS = ["theme", "classic", "modern", "stage", "typed"];
export const COLOURS = ["theme", "aqua", "ink", "berry", "moss", "sky", "rust", "plum"];
/** Kinds named the way the older event records name them. */
export const FROM_OLD = { concert: "gig", festival: "market", corporate: "workshop", social: "party", wedding: "wedding", conference: "conference" };
export const TO_OLD = { gig: "concert", market: "festival", workshop: "corporate", wedding: "wedding", conference: "conference" };
