export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-slate-200">
      <h1 className="text-3xl font-bold text-white">
        Privacy Policy — MSC Computer Store AI Messenger Assistant
      </h1>
      <p className="mt-2 text-xs text-slate-400">Last updated: December 2, 2026</p>

      <section className="mt-8 space-y-4 text-sm leading-relaxed">
        <h2 className="text-lg font-semibold text-white">1. Data We Collect</h2>
        <p>
          When you message the MSC Computer Store Facebook Page, we receive your Page-Scoped ID
          (PSID), public profile name, and the messages or images you send to assist with IT product
          recommendations, PC building, and customer support.
        </p>

        <h2 className="text-lg font-semibold text-white">2. How We Use Your Data</h2>
        <p>
          We use your messages strictly to answer questions, recommend computer hardware within your
          stated budget, check PC component compatibility, and connect you with human support staff
          when requested. We do not sell your personal data and never embed your PSID or personal
          information into third-party affiliate URLs.
        </p>

        <h2 className="text-lg font-semibold text-white">3. Affiliate Disclosure</h2>
        <p>
          MSC Computer Store participates in affiliate marketing programs (such as Shopee Affiliate)
          and may earn a commission when you purchase products through recommended links at no extra
          cost to you.
        </p>

        <h2 className="text-lg font-semibold text-white">4. Opt-Out & Data Deletion (PDPA)</h2>
        <p>
          You can opt out of automated messages at any time by replying &quot;STOP&quot; or
          &quot;ยกเลิกข้อความ&quot;. To request complete deletion of your conversation history and
          preferences, please visit our{" "}
          <a href="/data-deletion" className="text-sky-400 underline">
            Data Deletion Instructions
          </a>{" "}
          page or contact support@msccomputer.co.th.
        </p>
      </section>
    </main>
  );
}
