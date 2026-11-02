import { BriefcaseIcon, CapIcon, UsersIcon } from "@/components/ui/icons";

/** The headline, shared by the auth page and the landing page so one edit changes both. */
export function PitchHeadline() {
  return (
    <h1 className="text-display font-extrabold lg:text-hero">
      Find Jobs.
      <br />
      <span className="text-accent-strong">Build Skills.</span>
      <br />
      Grow Your Career.
    </h1>
  );
}

export const pitchSentence = "Connect with employers and short courses to build your skills and get hired.";

const features = [
  { label: "Top Employers", Icon: BriefcaseIcon },
  { label: "Short Courses", Icon: CapIcon },
  { label: "Career Support", Icon: UsersIcon },
];

/** Three small feature chips. Hidden on a phone by the caller's class. */
export function FeatureChips({ className = "" }: { className?: string }) {
  return (
    <ul className={`items-center gap-6 ${className}`.trim()}>
      {features.map(({ label, Icon }) => (
        <li key={label} className="flex items-center gap-3 text-small font-medium text-ink">
          <span className="flex size-11 items-center justify-center rounded-pill bg-surface text-ink shadow-card">
            <Icon />
          </span>
          {label}
        </li>
      ))}
    </ul>
  );
}
