import type { Metadata } from "next";
import { CONTACT_EMAIL, LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Data Deletion" };

export default function DataDeletionPage() {
  return (
    <LegalPage title="Data Deletion Instructions">
      <h2>Ask us to delete your data</h2>
      <p>
        Email {CONTACT_EMAIL} with the subject &quot;Data deletion&quot;. Tell us the Page or Instagram account you connected, or the one you
        sent messages or comments to, and your name or username there. We will delete the data within 30 days and confirm by email.
      </p>
      <h2>Remove the app&apos;s access</h2>
      <ul>
        <li>In the app, open Social Accounts and choose Disconnect. This deletes the stored access token.</li>
        <li>In Facebook, open Settings &amp; privacy, then Settings, then Business integrations, and remove the app.</li>
      </ul>
      <p>Removing access stops new data from being collected. Send the email above to have stored data deleted too.</p>
    </LegalPage>
  );
}
