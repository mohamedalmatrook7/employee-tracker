import { PrivacyContent } from "./privacy-content";

export const metadata = { title: "Privacy" };

// Public — no requireUser() here. See middleware.ts PUBLIC_PATHS.
export default function PrivacyPage() {
  return <PrivacyContent />;
}
