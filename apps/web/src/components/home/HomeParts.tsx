import Image from "next/image";
import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";
import { GlossTile, type TileTone } from "@/components/ui/GlossTile";

/**
 * Pieces of a signed-in home page that are the same for every role: the card surface, the dark pill,
 * the card title with its glossy tile, the "Soon" card, and the welcome card with its photo and floating
 * stat strip. The employer home uses these. (The seeker home keeps its own copies, from before they were
 * shared.)
 */

export const place = (i: number) => ({ "--i": i }) as React.CSSProperties;

export const homeCard = "shell-rise shell-lift rounded-card-lg border border-card-edge bg-card-warm p-6 shadow-card-soft";

/** The dark navy pill used for a card's one action. Auto width, 44px or taller. */
export const homePill =
  "press inline-flex min-h-touch items-center justify-center self-start rounded-pill bg-hero px-6 font-semibold text-on-hero transition-colors duration-(--motion-duration) ease-press hover:bg-hero-raised";

export function CardTitle({
  id,
  tone,
  icon,
  children,
}: {
  id: string;
  tone: TileTone;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <GlossTile tone={tone} squircle>
        {icon}
      </GlossTile>
      <h2 id={id} className="min-w-0 text-headline font-bold">
        {children}
      </h2>
    </div>
  );
}

export function SoonCard({
  i,
  tone,
  icon,
  title,
  text,
}: {
  i: number;
  tone: TileTone;
  icon: React.ReactNode;
  title: string;
  text: string;
}) {
  const id = `soon-${i}`;
  return (
    <section aria-labelledby={id} style={place(i)} className={`${homeCard} flex flex-col gap-4 lg:col-span-4`}>
      <div className="flex items-center justify-between gap-3">
        <GlossTile tone={tone} squircle>
          {icon}
        </GlossTile>
        <span className="rounded-pill bg-accent-tint px-3 py-1 text-small font-semibold text-accent-strong">Soon</span>
      </div>
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-headline font-bold">
          {title}
        </h2>
        <p className="text-ink-soft">{text}</p>
      </div>
    </section>
  );
}

export type WelcomeStat = { label: string; value: string };

/**
 * The welcome card: the photo fills it under a faint darkening and a navy gradient that is strongest
 * where the text is, the text, one pill, and a floating strip of three stats with serif values.
 *
 * The card reads its own width (a container query): on a narrow card (a phone, or 1024px with the
 * sidebar open) the text sits at the bottom and the gradient rises from the bottom; on a wide card the
 * text sits on the right and the gradient is strongest at the right, so the photo's main face should
 * be on its left. No blur. `narrowPosition` and `widePosition` are the photo's object-position on each
 * layout, picked so the main face shows clear of the text.
 */
export function WelcomeCard({
  photo,
  greeting,
  name,
  line,
  action,
  stats,
}: {
  photo: { src: string; alt: string; narrowPosition: string; widePosition: string };
  greeting: string;
  name: string;
  line: string;
  action: { href: string; label: string };
  stats: readonly WelcomeStat[];
}) {
  return (
    <div style={place(0)} className="shell-rise @container lg:col-span-8">
      <section
        aria-labelledby="welcome-title"
        className="relative isolate flex h-full min-h-[44rem] flex-col justify-end overflow-hidden rounded-welcome bg-hero text-on-hero shadow-hero @xl:min-h-[30rem] @xl:justify-between"
      >
        <div className="absolute inset-0 -z-30">
          <Image
            src={photo.src}
            alt={photo.alt}
            fill
            quality={85}
            sizes="(min-width: 1024px) min(60vw, 880px), 100vw"
            className={`object-cover ${photo.narrowPosition} ${photo.widePosition}`}
          />
        </div>
        <div aria-hidden="true" className="absolute inset-0 -z-20 bg-hero/20" />
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[linear-gradient(to_top,var(--color-hero)_0%,rgb(11_24_41/0.94)_38%,rgb(11_24_41/0.66)_54%,transparent_70%)] @xl:bg-[linear-gradient(to_left,rgb(11_24_41/0.95)_0%,rgb(11_24_41/0.9)_44%,rgb(11_24_41/0.6)_56%,transparent_70%)]"
        />

        <div className="flex flex-col items-start gap-4 px-6 pt-8 @xl:ml-auto @xl:w-[22rem] @xl:px-0 @xl:pt-10 @xl:pr-10">
          <h1
            id="welcome-title"
            className="font-editorial text-welcome font-normal text-on-hero @xl:text-[clamp(3rem,10cqw,4.5rem)] @xl:leading-none [overflow-wrap:anywhere]"
          >
            <span className="block">{greeting} </span>
            <em className="block italic">{name}</em>
          </h1>
          <p className="max-w-[28ch] text-lead text-on-hero-soft">{line}</p>
          <Link href={action.href} className={buttonClass("primary", "", "lg")}>
            {action.label}
          </Link>
        </div>

        <dl className="relative m-4 mt-8 grid grid-cols-3 divide-x divide-on-hero/15 rounded-stat bg-hero/85 py-4 @xl:m-7">
          {stats.map((stat) => (
            <div key={stat.label} className="flex min-w-0 flex-col-reverse items-center gap-1 px-2 text-center">
              <dt className="text-[0.75rem] font-semibold tracking-wider text-on-hero-soft uppercase">{stat.label}</dt>
              <dd className="max-w-full truncate font-editorial text-[1.25rem] leading-tight @xl:text-stat">{stat.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
