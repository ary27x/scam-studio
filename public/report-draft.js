(() => {
  const dialog = document.getElementById("report-dialog");
  const field = (id) => document.getElementById("report-" + id);
  const channel = field("channel");
  const caller = field("caller");
  const time = field("time");
  const loss = field("loss");
  const details = field("details");
  const preview = field("preview");
  const call = field("call");
  const site = field("site");
  const status = field("status");
  const messageChannels = ["Phone call", "SMS", "WhatsApp"];
  let reporting;

  function contactChannel(text) {
    if (/\bwhats\s?app\b|व्हाट्सऐप|वॉट्सऐप/i.test(text)) return "WhatsApp";
    if (/\bsms\b|एसएमएस/i.test(text)) return "SMS";
    if (/\b(?:calls?|called|caller|phone)\b|कॉल|फ़ोन|फोन/i.test(text)) return "Phone call";
    return "";
  }

  function incidentTime(text) {
    const labelled = text.match(/^[ \t]*(?:incident[ \t]+)?date[ \t]*(?:and[ \t]+time|\/[ \t]*time)[ \t]*:[ \t]*([^\r\n]+)/im)?.[1];
    if (labelled) return labelled.trim();
    const date = text.match(/^[ \t]*(?:incident[ \t]+)?date[ \t]*:[ \t]*([^\r\n]+)/im)?.[1];
    const hour = text.match(/^[ \t]*(?:incident[ \t]+)?time[ \t]*:[ \t]*([^\r\n]+)/im)?.[1];
    if (date || hour) return [date, hour].filter(Boolean).join(" ").trim();
    const receipt = text.match(
      /\b(?:received|got|answered)\s+(?:(?:a|an|the|this)\s+)?(?:(?:suspicious|scam|fake|phone|whatsapp)\s+)?(?:call|sms|message)(?:\s+from\s+\+?\d[\d(). -]*\d)?\s+((?:(?:on\s+)?(?:today|yesterday|\d{4}-\d{2}-\d{2})\b(?:\s+at\s+\d{1,2}(?::[0-5]\d)?(?:[ \t]*[ap]m)?)?|at\s+(?:\d{1,2}:[0-5]\d(?:[ \t]*[ap]m)?|\d{1,2}[ \t]*[ap]m)))/i,
    )?.[1];
    return receipt?.trim() ?? "";
  }

  function updatePreview() {
    const confirmedLoss = loss.value === "Yes";
    const useChakshu = !confirmedLoss && messageChannels.includes(channel.value);
    preview.value = [
      "Subject: Report of suspected cyber fraud",
      channel.value && "Contact channel: " + channel.value,
      caller.value.trim() && "Reported caller ID: " + caller.value.trim(),
      time.value.trim() && "Incident date and time: " + time.value.trim(),
      loss.value && "Money lost: " + loss.value,
      details.value.trim() && "What happened: " + details.value.trim(),
    ]
      .filter(Boolean)
      .join("\n");
    call.hidden = !confirmedLoss;
    call.href = "tel:" + reporting.helpline;
    call.textContent = "Call " + reporting.helpline;
    site.href = useChakshu ? reporting.chakshu : reporting.portal;
    site.classList.toggle("report-primary", !confirmedLoss);
    field("route").textContent = confirmedLoss
      ? "For financial loss, call " + reporting.helpline + " promptly. You can file a complaint at the National Cyber Crime Reporting Portal."
      : useChakshu
        ? "Use Chakshu on Sanchar Saathi to report suspicious calls, SMS, or WhatsApp messages."
        : "Use the National Cyber Crime Reporting Portal to find the right reporting category.";
    status.textContent = "";
  }

  for (const input of [channel, caller, time, loss, details]) {
    input.addEventListener("input", updatePreview);
  }

  document.getElementById("copy-report").onclick = async () => {
    try {
      await navigator.clipboard.writeText(preview.value);
      status.textContent = "Report copied.";
    } catch {
      preview.select();
      status.textContent = "Report selected. Use your device’s copy command.";
    }
  };

  window.scamStudioReport = {
    prepare(analysis, submittedText, destinations) {
      reporting = destinations;
      channel.value = contactChannel(submittedText) || contactChannel(analysis.scamType);
      caller.value = submittedText.match(/\b(?:call(?:ed)?(?: me)? from|caller[ -]?id\s*(?:showed|was|:))\s*(\+?\d(?:[\d ().-]*\d)?)(?![\d-])/i)?.[1] ?? "";
      time.value = incidentTime(submittedText);
      const reportedLoss = submittedText.match(/^[ \t]*(?:money|funds)[ \t]+lost[ \t]*:[ \t]*(yes|no)\b/im)?.[1]?.toLowerCase();
      loss.value = reportedLoss ? (reportedLoss === "yes" ? "Yes" : "No") : "";

      const introduction = {
        "Phone call": "This report concerns a suspected scam call.",
        SMS: "This report concerns a suspicious SMS.",
        WhatsApp: "This report concerns a suspicious WhatsApp message or call.",
      }[channel.value];
      const summary = analysis.verdict === "uncertain" ? "" : analysis.summary?.trim();
      details.value = [introduction, summary && "Possible scam pattern identified by the Studio: " + summary].filter(Boolean).join("\n");
      const button = document.getElementById("prepare-report");
      button.disabled = !reporting;
      button.onclick = () => {
        updatePreview();
        dialog.showModal();
      };
    },
  };
})();
