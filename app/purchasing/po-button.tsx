"use client";

import { useTransition } from "react";
import { markPoSent } from "../actions";
import { useToast } from "../toast";

export function PoButton({ vendorId, vendor, lineIds }: { vendorId: string; vendor: string; lineIds: string[] }) {
  const [pending, start] = useTransition();
  const toast = useToast();
  return (
    <button
      className="btn btn-primary"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const fd = new FormData();
          fd.set("vendor_id", vendorId);
          lineIds.forEach((id) => fd.append("line_id", id));
          await markPoSent(fd);
          toast(`PO for ${vendor} marked as sent`);
        })
      }
    >
      {pending ? "Saving…" : "Mark PO as sent"}
    </button>
  );
}
