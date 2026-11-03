"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useAction } from "@/components/use-action";
import { acceptInvitation } from "./actions";

export function AcceptButton({ token }: { token: string }) {
  const router = useRouter();
  const { run, pending, error } = useAction(acceptInvitation, {
    toastError: false,
    onSuccess: () => {
      router.push("/app");
      router.refresh();
    },
  });
  return (
    <div className="w-full">
      <Button size="lg" className="w-full" loading={pending} onClick={() => run(token)}>
        Accept invitation
      </Button>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
