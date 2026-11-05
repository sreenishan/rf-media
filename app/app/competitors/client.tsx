"use client";

import * as React from "react";
import { ClipboardPen, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { ChoiceChips, TagInput } from "@/components/tag-input";
import { useAction } from "@/components/use-action";
import { FORMATS, FORMAT_LABELS, platformList } from "@/lib/platforms";
import { deleteCompetitor, logObservation, saveCompetitor } from "./actions";

type Comp = { id?: string; platform: string; handle: string; url: string; notes: string };

export function AddCompetitor({ count, limit }: { count: number; limit: number }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)} disabled={count >= limit} title={count >= limit ? `Plan limit: ${limit}` : undefined}>
        <Plus /> Add competitor
      </Button>
      {open && <CompetitorDialog competitor={{ platform: "instagram", handle: "", url: "", notes: "" }} onClose={() => setOpen(false)} />}
    </>
  );
}

function CompetitorDialog({ competitor, onClose }: { competitor: Comp; onClose: () => void }) {
  const [v, setV] = React.useState(competitor);
  const save = useAction(saveCompetitor, { onSuccess: () => onClose() });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={competitor.id ? "Edit competitor" : "Add a public account"} description="Only public profiles. You'll log what you can see publicly.">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.run({ ...v, platform: v.platform as never }); }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Platform" htmlFor="cplat">
              <Select id="cplat" value={v.platform} onChange={(e) => setV({ ...v, platform: e.target.value })}>
                {platformList.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Public handle" htmlFor="chandle" error={save.fieldErrors.handle}>
              <Input id="chandle" value={v.handle} onChange={(e) => setV({ ...v, handle: e.target.value })} placeholder="@cafename" autoFocus />
            </Field>
          </div>
          <Field label="Profile URL" htmlFor="curl" optional error={save.fieldErrors.url}>
            <Input id="curl" type="url" value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} placeholder="https://" />
          </Field>
          <Field label="Notes" htmlFor="cnotes" optional>
            <Textarea id="cnotes" className="min-h-16" value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" loading={save.pending}>Save</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CompetitorActions({ competitor }: { competitor: Comp & { id: string } }) {
  const [edit, setEdit] = React.useState(false);
  const [observe, setObserve] = React.useState(false);
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const moreRef = React.useRef<HTMLButtonElement>(null);
  const del = useAction(deleteCompetitor);
  return (
    <div className="flex justify-end gap-1">
      <Button size="sm" variant="secondary" onClick={() => setObserve(true)}>
        <ClipboardPen /> Log
      </Button>
      <Menu>
        <MenuTrigger asChild>
          <Button ref={moreRef} size="icon-sm" variant="ghost" aria-label={`More actions for ${competitor.handle}`}>
            <MoreHorizontal />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={() => setEdit(true)}>
            <Pencil /> Edit
          </MenuItem>
          <MenuSeparator />
          <MenuItem destructive onSelect={() => setConfirmRemove(true)}>
            <Trash2 /> Remove
          </MenuItem>
        </MenuContent>
      </Menu>
      {/* Sibling of the menu (not inside it) so it survives the menu closing; focus returns to the … button. */}
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={(o) => !o && setConfirmRemove(false)}
        title={`Remove ${competitor.handle}?`}
        description="Its logged observations will be deleted."
        confirmLabel="Remove"
        onConfirm={() => del.run({ id: competitor.id })}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          moreRef.current?.focus();
        }}
      />
      {edit && <CompetitorDialog competitor={competitor} onClose={() => setEdit(false)} />}
      {observe && <ObservationDialog id={competitor.id} handle={competitor.handle} onClose={() => setObserve(false)} />}
    </div>
  );
}

function ObservationDialog({ id, handle, onClose }: { id: string; handle: string; onClose: () => void }) {
  const [themes, setThemes] = React.useState<string[]>([]);
  const [formats, setFormats] = React.useState<string[]>([]);
  const log = useAction(logObservation, { onSuccess: () => onClose() });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Log public observation · ${handle}`} description="Record what's visible on their public profile today. Leave unknown fields blank.">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            log.run({ id, postsLast30: f.get("posts") as never, themes, formats, typicalLikes: f.get("likes") as never, typicalComments: f.get("comments") as never, notes: String(f.get("notes") ?? "") });
          }}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Posts in last 30 days" htmlFor="oposts" error={log.fieldErrors.postsLast30}>
              <Input id="oposts" name="posts" inputMode="numeric" />
            </Field>
            <Field label="Typical likes" htmlFor="olikes" optional error={log.fieldErrors.typicalLikes}>
              <Input id="olikes" name="likes" inputMode="numeric" />
            </Field>
            <Field label="Typical comments" htmlFor="ocomments" optional error={log.fieldErrors.typicalComments}>
              <Input id="ocomments" name="comments" inputMode="numeric" />
            </Field>
          </div>
          <Field label="Main themes" htmlFor="othemes" hint="e.g. recipes, team, offers, events">
            <TagInput id="othemes" value={themes} onChange={setThemes} />
          </Field>
          <Field label="Formats seen">
            <ChoiceChips multiple options={FORMATS.map((f) => ({ value: f, label: FORMAT_LABELS[f] }))} value={formats} onChange={setFormats} />
          </Field>
          <Field label="Notes" htmlFor="onotes" optional>
            <Textarea id="onotes" name="notes" className="min-h-16" placeholder="What stood out? (Don't paste their content.)" />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" loading={log.pending}>Save observation</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
