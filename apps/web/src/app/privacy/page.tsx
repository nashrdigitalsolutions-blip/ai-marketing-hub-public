import type { Metadata } from "next";
import { CONTACT_EMAIL, LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Privacy Policy" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <p>This app manages Facebook Pages and Instagram professional accounts that their owners connect through Meta&apos;s official login.</p>
      <h2>What we collect</h2>
      <ul>
        <li>Account details of people who use the app: name, email address and a hashed password.</li>
        <li>From connected Pages and Instagram accounts: account id, name, username, picture, follower count, access tokens, posts and their performance.</li>
        <li>Messages and comments sent to those accounts, the sender&apos;s name and id, and details they share that are saved as sales leads.</li>
        <li>If an ad account is connected: its campaigns, spend and results.</li>
      </ul>
      <h2>How we use it</h2>
      <p>Only to publish content, answer messages and comments, keep a record of enquiries and report on performance. We do not sell this data or use it to advertise to you.</p>
      <h2>Where it is kept and who processes it</h2>
      <p>The app is hosted on Vercel and its database on Supabase. Data is exchanged with Meta to provide the features above. Meta access tokens are encrypted before they are stored. To draft replies and content, message and comment text and brand information may be sent to Groq, an AI processing provider.</p>
      <h2>How long we keep it</h2>
      <p>Until it is deleted on request or the workspace is closed. Disconnecting an account deletes its stored access token; its history is kept until you ask us to delete it.</p>
      <h2>Deleting your data</h2>
      <p>See <a className="text-indigo-600 underline" href="/data-deletion">data deletion instructions</a>.</p>
      <h2>Contact</h2>
      <p>{CONTACT_EMAIL}</p>
    </LegalPage>
  );
}
