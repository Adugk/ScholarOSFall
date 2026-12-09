/* ============================================================
   SEED DATA
   One entry per term (each term is its own tab on the Schedule
   page). Parsed from Adonay's Durham College registration PDFs.
   Only used to fill a term the first time this device sees it,
   or when "Restore default schedules" is used in Settings —
   after that, the user's own edits (in localStorage) win.
   New terms can also be created in the app ("+ New term").
   ============================================================ */

// Each course = one card of info + zero or more scheduled meetings.
// day: 1=Mon ... 5=Fri. Times are 24h "HH:MM".
const SEED_TERMS = [
  {
    id: "fall-2026",
    name: "Fall 2026",
    start: "2026-09-08",
    end: "2026-12-18",
    courses: [
      {
        code: "COSC 1200",
        title: "Object-Oriented Programming 1",
        instructor: "Senter, Stephen",
        credits: 6.0,
        color: "#D1495B",
        meetings: [
          { day: 1, start: "12:10", end: "14:00", room: "H134", type: "Lecture" },
          { day: 4, start: "16:10", end: "18:00", room: "C318", type: "Lab" },
          { day: 5, start: "12:10", end: "14:00", room: "C320", type: "Lecture" },
        ],
      },
      {
        code: "INFT 1207",
        title: "Software Testing and Automation",
        instructor: "Abbas, Jahanzeb",
        credits: 4.0,
        color: "#3D9A83",
        meetings: [
          { day: 3, start: "14:10", end: "16:00", room: "C243", type: "Lecture" },
          { day: 4, start: "12:10", end: "14:00", room: "C319", type: "Lab" },
        ],
      },
      {
        code: "INFT 1206",
        title: "Web Development - Fundamentals",
        instructor: "Puffer, Darren",
        credits: 4.0,
        color: "#C24E7A",
        meetings: [
          { day: 2, start: "08:10", end: "10:00", room: "C319", type: "Lecture" },
          { day: 5, start: "15:10", end: "17:00", room: "C316", type: "Lab" },
        ],
      },
      {
        code: "MGMT 1223",
        title: "Systems Development 1",
        instructor: "Khan, Nargis",
        credits: 3.0,
        color: "#3D8FB4",
        meetings: [
          { day: 3, start: "08:10", end: "10:00", room: "C243", type: "Lecture" },
          { day: 4, start: "14:10", end: "15:00", room: "B221", type: "Lab" },
        ],
      },
      {
        code: "MGMT 1224",
        title: "Business for IT Professionals",
        instructor: "Tellez, Elizabeth",
        credits: 3.0,
        color: "#E8A33D",
        meetings: [
          { day: 3, start: "10:10", end: "12:00", room: "C243 / Online", type: "Lecture" },
        ],
      },
      {
        code: "GNED 1119",
        title: "Money Matters",
        instructor: "Kochhar, Harpreet",
        credits: 3.0,
        color: "#6FA96F",
        online: true,
        meetings: [],
      },
      {
        code: "BLCK 1000",
        title: "Block Max (Non-Course)",
        instructor: "",
        credits: 0,
        color: "#C9B458",
        online: true,
        unscheduled: true,
        meetings: [],
      },
      {
        code: "ADVI 0006",
        title: "BIT Advising",
        instructor: "Dunlop, Heather / St. Onge, Julie / Stone, Kayley / Chilton, Melissa",
        credits: 0,
        color: "#9B6FB4",
        online: true,
        meetings: [],
      },
      {
        code: "GRP 0006",
        title: "Computer Programmer Stream",
        instructor: "Shamas, Mohammad",
        credits: 0,
        color: "#5B7FD6",
        online: true,
        meetings: [],
      },
      {
        code: "GRP 0026",
        title: "Chamber of Commerce Information Stream",
        instructor: "Garrett, Peter",
        credits: 0,
        color: "#7C7FC9",
        online: true,
        meetings: [],
      },
    ],
  },
  {
    id: "winter-2027",
    name: "Winter 2027",
    start: "2027-01-11",
    end: "2027-04-23",
    courses: [
      {
        code: "COSC 2100",
        title: "Object-Oriented Programming 2",
        instructor: "Kirkwood, Michelle",
        credits: 6.0,
        color: "#3D9A83",
        meetings: [
          { day: 1, start: "10:10", end: "12:00", room: "JW203", type: "Lecture" },
          { day: 3, start: "14:10", end: "16:00", room: "C224", type: "Lecture" },
          { day: 4, start: "15:10", end: "17:00", room: "A150", type: "Lab" },
        ],
      },
      {
        code: "MGMT 2107",
        title: "Systems Development 2",
        instructor: "Gaertner, Jerrard",
        credits: 3.0,
        color: "#D1495B",
        meetings: [
          { day: 2, start: "13:10", end: "15:00", room: "B221", type: "Lecture" },
          { day: 4, start: "17:10", end: "18:00", room: "C246", type: "Lab" },
        ],
      },
      {
        code: "COMM 2109",
        title: "IT Career Essentials",
        instructor: "Bittencourt, Marcos",
        credits: 3.0,
        color: "#E8A33D",
        meetings: [
          { day: 3, start: "16:10", end: "18:00", room: "C319 / Online", type: "Lecture" },
        ],
      },
      {
        code: "INFT 2100",
        title: "Web Development - Intermediate",
        instructor: "Puffer, Darren",
        credits: 4.0,
        color: "#C24E7A",
        meetings: [
          { day: 1, start: "12:10", end: "14:00", room: "H134", type: "Lecture" },
          { day: 5, start: "10:10", end: "12:00", room: "C249", type: "Lecture" },
        ],
      },
      {
        code: "INFT 2101",
        title: "Database Development 1",
        instructor: "Senter, Stephen",
        credits: 4.0,
        color: "#3D8FB4",
        meetings: [
          { day: 2, start: "16:10", end: "18:00", room: "A317", type: "Lecture" },
          { day: 5, start: "14:10", end: "16:00", room: "C138", type: "Lecture" },
        ],
      },
      {
        code: "GNED 1465",
        title: "Youth and Social Regulation",
        instructor: "Boyes, Alison",
        credits: 3.0,
        color: "#6FA96F",
        online: true,
        meetings: [],
      },
      {
        code: "BLCK 1000",
        title: "Block Max (Non-Course)",
        instructor: "",
        credits: 0,
        color: "#C9B458",
        online: true,
        unscheduled: true,
        meetings: [],
      },
      {
        code: "ADVI 0006",
        title: "BIT Advising",
        instructor: "Chilton, Melissa / Thomson, Stephanie / St. Onge, Julie / Dunlop, Heather",
        credits: 0,
        color: "#9B6FB4",
        online: true,
        meetings: [],
      },
      {
        code: "GRP 0006",
        title: "Computer Programmer Stream",
        instructor: "Shamas, Mohammad",
        credits: 0,
        color: "#5B7FD6",
        online: true,
        meetings: [],
      },
      {
        code: "GRP 0026",
        title: "Chamber of Commerce Information Stream",
        instructor: "Garrett, Peter",
        credits: 0,
        color: "#7C7FC9",
        online: true,
        meetings: [],
      },
    ],
  },
];

// Nothing is pre-loaded here for assignments/notes/flashcards/habits —
// those start empty and are entirely user-created.
const SEED_ASSIGNMENTS = [];
const SEED_DECKS = [];
const SEED_FLASHCARDS = [];
const SEED_NOTES = [];
const SEED_HABITS = [];
const SEED_GOALS = [];
