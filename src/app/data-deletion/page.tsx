export default function DataDeletionPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-slate-200">
      <h1 className="text-3xl font-bold text-white">
        User Data Deletion Instructions — MSC Computer Store
      </h1>
      <p className="mt-2 text-xs text-slate-400">PDPA & Meta Platform Compliance</p>

      <section className="mt-8 space-y-4 text-sm leading-relaxed">
        <p>
          If you have interacted with the MSC Computer Store Facebook Messenger AI Assistant and
          would like to delete your stored conversation history, preferences, and profile data, you
          can request deletion through either of the following methods:
        </p>

        <ol className="list-decimal space-y-2 pl-6">
          <li>
            Send the message <strong>&quot;ลบข้อมูลของฉัน&quot;</strong> or{" "}
            <strong>&quot;Delete my data&quot;</strong> to the MSC Computer Store Facebook Page.
          </li>
          <li>
            Email <strong>support@msccomputer.co.th</strong> with your Facebook display name and the
            approximate date of your conversation.
          </li>
        </ol>

        <p>
          Upon verification, our administrators will permanently remove your MessengerCustomer
          record, conversation history, preferences, and consent logs within 7 business days.
        </p>
      </section>
    </main>
  );
}
