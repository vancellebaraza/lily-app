import type { AdminPayment, CompanyProfile, FailureCode, ReviewReason } from "./types";

/*
 * A year of made-up history for the browser demo only (createMockFetch's `seedHistory` option): more
 * employers in every approval state, and about 1,300 payments, so the superadmin Employers and Payments
 * pages have something real-looking to page through (well past 1,000). Tests do not turn it on, so their
 * small fixed data stays as it is. Everything is drawn from a fixed seed: the same on every load.
 */

/** A small seeded random number generator (mulberry32): the same numbers every time. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type HistoryEmployer = {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  status: "pending" | "approved" | "rejected";
  created_at: string;
  decided_at: string | null;
  reason: string | null;
  company: CompanyProfile;
};

// company, industry, size, town, contact, email domain, status
const RAW: [string, string, string, string, string, string, HistoryEmployer["status"]][] = [
  ["Kijani Fresh Grocers", "Retail", "11-50", "Nairobi", "Mary Wanjiku", "kijanifresh.co.ke", "approved"],
  ["Nairobi Data Works", "Technology", "11-50", "Nairobi", "Daniel Kiprop", "nairobidata.co.ke", "approved"],
  ["Pwani Couriers", "Transport and logistics", "51-200", "Mombasa", "Said Abdalla", "pwanicouriers.co.ke", "approved"],
  ["Rift Solar", "Energy", "11-50", "Eldoret", "Ruth Jepkosgei", "riftsolar.co.ke", "approved"],
  ["Mlima Coffee Estates", "Agriculture", "201-500", "Nyeri", "James Maina", "mlimacoffee.co.ke", "approved"],
  ["Lakeside Clinics", "Health", "51-200", "Kisumu", "Dr. Akinyi Odera", "lakesideclinics.co.ke", "approved"],
  ["Tausi Hotels & Resorts", "Hospitality", "201-500", "Diani", "Fatma Omar", "tausihotels.co.ke", "approved"],
  ["Jenga Builders", "Construction", "51-200", "Nakuru", "Peter Njoroge", "jengabuilders.co.ke", "approved"],
  ["Safari Ledger Accountants", "Finance", "11-50", "Nairobi", "Grace Muthoni", "safariledger.co.ke", "approved"],
  ["Upendo Schools", "Education", "51-200", "Machakos", "Joseph Mutua", "upendoschools.ac.ke", "approved"],
  ["Mavuno Agro Supplies", "Agriculture", "11-50", "Kitale", "Esther Wafula", "mavunoagro.co.ke", "approved"],
  ["Bahari Fisheries", "Food processing", "51-200", "Kilifi", "Hamisi Juma", "baharifish.co.ke", "approved"],
  ["Nuru Telecom Services", "Telecommunications", "201-500", "Nairobi", "Lucy Achieng", "nurutelecom.co.ke", "approved"],
  ["Simba Security Ltd", "Security", "201-500", "Nairobi", "Michael Otieno", "simbasecurity.co.ke", "approved"],
  ["Kazi Kwa Vijana Foundation", "Non-profit", "11-50", "Kakamega", "Agnes Nekesa", "kazivijana.or.ke", "approved"],
  ["Tembo Motors", "Automotive", "51-200", "Thika", "Samuel Kamau", "tembomotors.co.ke", "approved"],
  ["Zawadi Bakery", "Food and drink", "1-10", "Nanyuki", "Naomi Wairimu", "gmail.com", "pending"],
  ["Ujuzi Digital Agency", "Marketing", "11-50", "Nairobi", "Brian Odhiambo", "ujuzidigital.co.ke", "pending"],
  ["Mto Water Solutions", "Utilities", "11-50", "Garissa", "Abdi Hassan", "mtowater.co.ke", "pending"],
  ["Imara Pharmacy", "Health", "1-10", "Embu", "Janet Kendi", "imarapharmacy.co.ke", "pending"],
  ["Quick Cash Jobs", "", "", "", "K. Otieno", "yahoo.com", "rejected"],
  ["Mega Opportunities Agency", "Recruitment", "1-10", "Nairobi", "Victor Ouma", "gmail.com", "rejected"],
  ["Golden Visa Travel", "Travel", "1-10", "Mombasa", "Rose Kerubo", "outlook.com", "rejected"],
];

const REJECT_REASONS = [
  "We could not confirm the business: no registration details and the website does not load.",
  "The profile asks job seekers for a fee before an interview. That is not allowed on Apptitude.",
  "The company details do not match the contact email. Please sign up with a company email.",
];

export function historyEmployers(): HistoryEmployer[] {
  const rand = seeded(7);
  const start = Date.parse("2025-12-05T08:00:00.000Z");
  return RAW.map(([company, industry, size, town, contact, domain, status], i) => {
    const created = start + Math.floor(((i + rand()) / RAW.length) * 355 * 86_400_000);
    const first = contact.split(/\s+/).filter((w) => !w.endsWith("."))[0].toLowerCase();
    const email = domain.includes(".co") || domain.includes(".or") || domain.includes(".ac") ? `${first}@${domain}` : `${first}.${company.split(" ")[0].toLowerCase()}@${domain}`;
    const decided = status === "pending" ? null : new Date(created + (1 + Math.floor(rand() * 3)) * 86_400_000 + 3 * 3_600_000).toISOString();
    const slug = company.toLowerCase().replace(/[^a-z0-9]+/g, "");
    return {
      id: hid(300 + i),
      email,
      full_name: contact,
      phone: `2547${String(10_000_000 + Math.floor(rand() * 89_999_999)).slice(0, 8)}`,
      status,
      created_at: new Date(created).toISOString(),
      decided_at: decided,
      reason: status === "rejected" ? REJECT_REASONS[i % REJECT_REASONS.length] : null,
      company: {
        company_name: company,
        industry,
        size,
        location: town,
        website: industry ? `https://${slug}.example.com` : "",
        description: industry
          ? `${company} is a ${size}-person ${industry.toLowerCase()} business based in ${town}. We hire through Apptitude for roles across our teams and value people who are reliable and keen to learn.`
          : "We have many jobs. Contact us.",
      },
    };
  });
}

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
const FAILURES: FailureCode[] = ["user_cancelled", "insufficient_funds", "timeout", "user_cancelled", "failed"];
const REVIEWS: ReviewReason[] = ["amount_mismatch", "receipt_reused", "missing_receipt"];

/**
 * About 1,300 payments over the year up to `now`, newest last, from the approved employers. Roughly 78% paid,
 * 10% failed, 9% expired, a handful held for review, and three still waiting for M-Pesa from the last minutes.
 */
export function historyPayments(now: number, employers: { id: string; name: string }[]): AdminPayment[] {
  if (employers.length === 0) return [];
  const rand = seeded(2026);
  const receipt = () => `S${Array.from({ length: 9 }, () => LETTERS[Math.floor(rand() * LETTERS.length)]).join("")}`;
  const year = 365 * 86_400_000;
  const out: AdminPayment[] = [];
  const COUNT = 1290;
  for (let i = 0; i < COUNT; i++) {
    // More activity in recent months: the platform is growing.
    const age = Math.pow(rand(), 1.35) * (year - 3_600_000) + 3_600_000;
    const created = now - age;
    const who = employers[Math.floor(Math.pow(rand(), 1.6) * employers.length)];
    const course = rand() < 0.12;
    const roll = rand();
    const status = roll < 0.78 ? "paid" : roll < 0.88 ? "failed" : roll < 0.97 ? "expired" : age < 120 * 86_400_000 && roll < 0.985 ? "needs_review" : "paid";
    const created_at = new Date(created).toISOString();
    const amount = course ? [1500, 2500, 3500][Math.floor(rand() * 3)] : 500;
    const paidAt = status === "paid" ? new Date(created + 20_000 + rand() * 60_000).toISOString() : null;
    const held = status === "needs_review";
    const reason = held ? REVIEWS[Math.floor(rand() * REVIEWS.length)] : null;
    out.push({
      id: `hist-${String(i + 1).padStart(4, "0")}`,
      employer_id: who.id,
      employer_name: who.name,
      target_type: course ? "course" : "unlock",
      target_id: hid(900_000 + i),
      amount_kes: amount,
      phone: `*********${String(100 + Math.floor(rand() * 900))}`,
      status,
      mpesa_receipt: status === "paid" ? receipt() : null,
      failure_reason: status === "failed" ? FAILURES[Math.floor(rand() * FAILURES.length)] : null,
      review_reason: reason,
      reported_amount_kes: held ? (reason === "amount_mismatch" ? amount - 100 : amount) : null,
      reported_receipt: held && reason !== "missing_receipt" ? receipt() : null,
      created_at,
      expires_at: new Date(created + 120_000).toISOString(),
      paid_at: paidAt,
      last_queried_at: held ? new Date(created + 90_000).toISOString() : null,
    });
  }
  for (let i = 0; i < 3; i++) {
    const created = now - (2 + i * 3) * 60_000;
    const who = employers[i % employers.length];
    out.push({
      id: `hist-live-${i + 1}`,
      employer_id: who.id,
      employer_name: who.name,
      target_type: "unlock",
      target_id: hid(990_000 + i),
      amount_kes: 500,
      phone: `*********${String(200 + i * 37)}`,
      status: "pending",
      mpesa_receipt: null,
      failure_reason: null,
      review_reason: null,
      reported_amount_kes: null,
      reported_receipt: null,
      created_at: new Date(created).toISOString(),
      expires_at: new Date(created + 15 * 60_000).toISOString(),
      paid_at: null,
      last_queried_at: null,
    });
  }
  return out;
}
