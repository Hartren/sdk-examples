import { useCallback, useState } from "react";

/** Which report a host page should label as signed: the open one, and only if it was signed here. */
export function useSignedReport() {
  const [openId, setOpenId] = useState("");
  const [signedIds, setSignedIds] = useState<ReadonlySet<string>>(new Set());
  const onSigned = useCallback((reportId: string) => setSignedIds((ids) => new Set(ids).add(reportId)), []);
  return { signedId: signedIds.has(openId) ? openId : null, onOpened: setOpenId, onSigned };
}
