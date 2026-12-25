// The exercise list (free-exercise-db, public domain) and four workouts to start from.
import { readFileSync } from "node:fs";

const ALL = JSON.parse(readFileSync(new URL("./exercises.json", import.meta.url), "utf8"));
const BY_ID = new Map(ALL.map((x) => [x.id, x])), plain = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// Under its id too, so a name the list used to carry still finds it.
const BY_NAME = new Map([...ALL.map((x) => [plain(x.id.replace(/_/g, " ")), x]), ...ALL.map((x) => [plain(x.name), x])]);
// What people call them, for old records and files from other apps.
const SAME = { squat: "Barbell_Squat", "back squat": "Barbell_Squat", "squat barbell": "Barbell_Squat", "bench": "Barbell_Bench_Press_-_Medium_Grip", "bench press": "Barbell_Bench_Press_-_Medium_Grip", "bench press barbell": "Barbell_Bench_Press_-_Medium_Grip", "barbell bench press": "Barbell_Bench_Press_-_Medium_Grip", deadlift: "Barbell_Deadlift", "deadlift barbell": "Barbell_Deadlift", "overhead press": "Standing_Military_Press", "overhead press barbell": "Standing_Military_Press", ohp: "Standing_Military_Press", "barbell row": "Bent_Over_Barbell_Row", "bent over row": "Bent_Over_Barbell_Row", "bent over row barbell": "Bent_Over_Barbell_Row", "pull up": "Pullups", "pull ups": "Pullups", "chin up": "Chin-Up", "push up": "Pushups", "push ups": "Pushups", "lat pulldown": "Wide-Grip_Lat_Pulldown", "lat pulldown cable": "Wide-Grip_Lat_Pulldown", "front squat": "Front_Barbell_Squat", "hip thrust": "Barbell_Hip_Thrust", "leg extension": "Leg_Extensions", "leg curl": "Lying_Leg_Curls", "bicep curl": "Dumbbell_Bicep_Curl", "lateral raise": "Side_Lateral_Raise", "lateral raise dumbbell": "Side_Lateral_Raise" };

export const exercise = (id) => BY_ID.get(String(id || "")) || null;
export const named = (name) => { const k = plain(name); return BY_NAME.get(k) || BY_ID.get(SAME[k]) || null; };
/** The list without the instructions: small enough to keep on the phone. */
export const LIST = ALL.map(({ how: _how, ...x }) => x);

const lift = (ex, sets, lo, hi, rest = 120) => { const x = BY_ID.get(ex); return { ex, name: x.name, mode: x.mode, sets, lo, hi, rest }; };
export const STARTERS = [
  { id: "starter-full", name: "Full body", about: "One session that covers everything. Good two or three days a week.", lifts: [lift("Barbell_Squat", 3, 5, 8, 180), lift("Barbell_Bench_Press_-_Medium_Grip", 3, 5, 8, 150), lift("Bent_Over_Barbell_Row", 3, 6, 10), lift("Romanian_Deadlift", 2, 8, 12), lift("Plank", 3, 30, 60, 60)] },
  { id: "starter-upper", name: "Upper body", about: "Push and pull for chest, back, shoulders and arms.", lifts: [lift("Barbell_Bench_Press_-_Medium_Grip", 4, 5, 8, 150), lift("Bent_Over_Barbell_Row", 4, 6, 10), lift("Standing_Military_Press", 3, 6, 10), lift("Wide-Grip_Lat_Pulldown", 3, 8, 12, 90), lift("Dumbbell_Bicep_Curl", 3, 10, 15, 60), lift("Triceps_Pushdown", 3, 10, 15, 60)] },
  { id: "starter-lower", name: "Lower body", about: "Squat, hinge and calves.", lifts: [lift("Barbell_Squat", 4, 5, 8, 180), lift("Romanian_Deadlift", 3, 8, 10, 150), lift("Leg_Press", 3, 10, 15), lift("Lying_Leg_Curls", 3, 10, 15, 90), lift("Standing_Calf_Raises", 4, 10, 15, 60)] },
  { id: "starter-home", name: "No equipment", about: "Bodyweight only. A floor is enough.", lifts: [lift("Bodyweight_Squat", 3, 12, 20, 60), lift("Pushups", 3, 6, 15, 90), lift("Bodyweight_Walking_Lunge", 3, 10, 16, 60), lift("Plank", 3, 30, 60, 60)] },
];
