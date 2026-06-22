export interface FormConfig { enabled: boolean; toEmail: string; n8nWebhook?: string }
export interface LinkItem { label: string; href: string }
export interface SiteConfig {
  domain: string;
  title: string;
  description: string;
  themeColor: string;
  accentColor: string;
  ogImage?: string;
  analyticsId?: string;
  hero: { heading: string; subheading?: string; image?: string };
  links?: LinkItem[];
  cta?: { label: string; href: string };
  bio?: { heading?: string; body: string; image?: string };
  form?: FormConfig;
  socials?: LinkItem[];
}

export const site: SiteConfig = {
  domain: "fourdayswithai.com",
  title: "Four Days with AI",
  description:
    "An evidence-packed case for using AI efficiency to shorten the workweek rather than expand the workload.",
  themeColor: "#1b1b2f",
  accentColor: "#4f46e5",
  ogImage: "/assets/share.jpg",
  hero: {
    heading: "Let automation buy us more time off for rest and rejuvenation.",
    subheading:
      "An evidence-packed case for using AI efficiency to shorten the workweek rather than expand the workload.",
    image: "/assets/bg.jpg",
  },
  // The page builds its own sections + forms; the generic ContactForm stays off.
  form: { enabled: false, toEmail: "hello@fourdayswithai.com" },
};
