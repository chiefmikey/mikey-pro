// The eslint formatter audit-ship reads: what it counts and nothing else. The
// built-in `json` formatter embeds each file's source and fixed output, which
// makes the report of a large repo hundreds of megabytes.
export default function lintCountsFormatter(results) {
  return JSON.stringify(
    results.map(({ errorCount, fatalErrorCount, filePath, messages }) => ({
      errorCount,
      fatalErrorCount,
      filePath,
      messages: messages.map(({ fatal, ruleId, severity }) => ({
        fatal,
        ruleId,
        severity,
      })),
    })),
  );
}
