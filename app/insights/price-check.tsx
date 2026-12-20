"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkPrices } from "../actions";
import { useToast } from "../toast";

export function PriceCheckButton({ running }: { running: boolean }) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <button
      className="btn"
      disabled={pending || running}
      onClick={() =>
        start(async () => {
          const res = await checkPrices();
          if ("error" in res && res.error) return toast(res.error, { kind: "error" });
          toast(`Checking ${"count" in res ? res.count : ""} items in the background. Refresh in a couple of minutes.`);
          setTimeout(() => router.refresh(), 4000);
        })
      }
    >
      {running ? "Checking…" : pending ? "Starting…" : "Check prices now"}
    </button>
  );
}
