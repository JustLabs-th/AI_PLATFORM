import Image from "next/image";
import { Link2, Mail, MapPin, Phone } from "lucide-react";

const technologies = [
  {
    name: "Next.js",
    description:
      "React framework for server-side rendering and static generation of production apps.",
    link: "https://nextjs.org/docs",
  },
  {
    name: "TypeScript",
    description:
      "Strongly typed superset of JavaScript, used across every layer of the platform.",
    link: "https://www.typescriptlang.org/docs/",
  },
  {
    name: "React",
    description: "Library for building the user interfaces of every frontend app.",
    link: "https://react.dev/",
  },
  {
    name: "Redis",
    description:
      "High-performance caching used by the backend for session and job-state lookups.",
    link: "https://redis.io/docs/",
  },
];

const contactInfo = [
  {
    icon: Mail,
    label: "Email",
    value: "poomkiad_k@sumitomorubber.co.th",
    link: "mailto:poomkiad_k@sumitomorubber.co.th",
  },
  {
    icon: Phone,
    label: "Phone",
    value: "3611 Poomkiad",
    link: "tel:+6602xxxxxxx",
  },
  {
    icon: MapPin,
    label: "Location",
    value: "Sumitomo Rubber, Rayong Thailand",
    link: null,
  },
  {
    icon: Link2,
    label: "GitHub",
    value: "github.com/poomkiadpoomphumi",
    link: "https://github.com/poomkiadpoomphumi",
  },
];

/**
 * Static "about" page — redesigned in daisyUI rather than ported 1:1 from
 * the MUI original (no theme-mode-conditional image filters, no per-field
 * sx overrides). Content only; nothing here calls the AI backend.
 */
export default function AboutPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 overflow-y-auto p-6">
      <div className="hero rounded-box bg-base-200">
        <div className="hero-content flex-col gap-4 py-8 text-center sm:flex-row sm:text-left">
          <div className="avatar">
            <div className="w-16 rounded-box bg-base-100 ring ring-base-300 sm:w-20">
              <Image src="/sumitomo.png" alt="Sumitomo Rubber logo" width={80} height={80} />
            </div>
          </div>
          <div>
            <h1 className="text-2xl font-bold sm:text-3xl">TIANYAN</h1>
            <p className="text-sm text-base-content/60">
              TIANYAN Industrial Vision &amp; Edge AI Platform &middot; by piepie
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-box border border-base-300 bg-base-100 p-6">
        <p className="text-sm leading-relaxed">
          TIANYAN is Sumitomo Rubber Thailand&apos;s internal platform for building, deploying,
          and monitoring industrial computer-vision solutions.
        </p>
        <p className="mt-3 text-sm leading-relaxed text-base-content/70">
          It connects datasets, model training, visual workflows, Edge devices, and production
          monitoring in one operational workspace.
        </p>
      </div>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-base-content/70">Technologies we use</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {technologies.map((tech) => (
            <a
              key={tech.name}
              href={tech.link}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-box border border-base-300 bg-base-100 p-4 transition-colors hover:border-primary/40 hover:bg-base-200"
            >
              <h3 className="text-sm font-semibold">{tech.name}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-base-content/60">
                {tech.description}
              </p>
              <span className="badge badge-primary badge-outline badge-sm mt-3">In use</span>
            </a>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 rounded-box border border-base-300 bg-base-100 p-6 lg:grid-cols-2">
        <div>
          <h2 className="mb-4 text-sm font-semibold text-base-content/70">Contact us</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {contactInfo.map((contact) => {
              const Icon = contact.icon;
              const body = (
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-base-200 text-base-content/60">
                    <Icon size={16} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs text-base-content/50">{contact.label}</p>
                    <p className="truncate text-sm font-medium">{contact.value}</p>
                  </div>
                </div>
              );
              return contact.link ? (
                <a
                  key={contact.label}
                  href={contact.link}
                  target={contact.link.startsWith("http") ? "_blank" : undefined}
                  rel="noopener noreferrer"
                  className="hover:text-primary"
                >
                  {body}
                </a>
              ) : (
                <div key={contact.label}>{body}</div>
              );
            })}
          </div>
        </div>

        <div>
          <h2 className="mb-4 text-sm font-semibold text-base-content/70">Company location</h2>
          <div className="h-64 w-full overflow-hidden rounded-box border border-base-300">
            <iframe
              title="Sumitomo Rubber Thailand location"
              src="https://www.google.com/maps/embed?pb=!1m14!1m8!1m3!1d6730.670998751347!2d101.11703612872245!3d12.962285669796557!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x3102c258f04be213%3A0x2b025d04a5e9b0da!2z4Lia4Lij4Li04Lip4Lix4LiX4LiL4Li54Lih4Li04LmC4LiV4LmC4Lih4Lij4Lix4Lia4LmA4Lia4Lit4Lij4LmMIOC5hOC4l-C4ouC5geC4peC4meC4lOC5jCDguIjguLPguIHguLHguJQ!5e0!3m2!1sth!2sth!4v1758257527395!5m2!1sth!2sth"
              width="100%"
              height="100%"
              style={{ border: 0 }}
              allowFullScreen
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
            />
          </div>
        </div>
      </section>
    </main>
  );
}
