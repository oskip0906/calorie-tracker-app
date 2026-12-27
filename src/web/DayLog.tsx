import { useRef, type ReactNode } from "react";
import { Button } from "@/components/teddyui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/teddyui/dropdown-menu";
import { Empty, EmptyActions, EmptyMedia, EmptyTitle } from "@/components/teddyui/empty";
import { Icon } from "@/components/teddyui/icon";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemEnd,
  ItemGroup,
  ItemGroupLabel,
  ItemTitle,
} from "@/components/teddyui/item";
import { local, type Entry, type Period } from "../shared/meal.js";
import { entryName } from "./foods.js";
import { kcal } from "./format.js";
import { mealCount } from "./history.js";
import { Estimate } from "./ui.js";

type EntryActions = {
  edit: (entry: Entry) => void;
  repeat: (entry: Entry) => void;
  remove: (entry: Entry) => void;
};

type LogProps = EntryActions & {
  data: Period;
  disabled: boolean;
  expanded: string[];
  toggle: (id: string, open: boolean) => void;
  /** Forms take the place of the entry they change. A new one leads the list. */
  adding: ReactNode;
  editing: { id: string; form: ReactNode } | null;
  add: () => void;
  more: () => void;
};

export function DayLog({ data, disabled, expanded, toggle, adding, editing, add, more, ...actions }: LogProps) {
  const locked = disabled || !!adding || !!editing;
  return (
    <section className="log" aria-label="Food log">
      {adding}
      {!data.meals.length && !adding && (
        <Empty>
          <EmptyMedia>
            <Icon name="list" />
          </EmptyMedia>
          <EmptyTitle level={2}>No entries for this day</EmptyTitle>
          <EmptyActions>
            <Button id="add-first" variant="outline" disabled={locked} onClick={add}>
              <Icon name="plus" />
              Add food
            </Button>
          </EmptyActions>
        </Empty>
      )}
      <ItemGroup role="list" aria-label="Entries">
        {data.meals.map((entry) =>
          editing?.id === entry.id ? (
            <div role="listitem" key={entry.id} id={"meal-" + entry.id}>
              {editing.form}
            </div>
          ) : (
            <EntryRow
              key={entry.id}
              entry={entry}
              zone={data.timezone}
              disabled={locked}
              open={expanded.includes(entry.id)}
              toggle={(open) => toggle(entry.id, open)}
              {...actions}
            />
          ),
        )}
      </ItemGroup>
      {data.has_more && (
        <Button id="load-more" variant="outline" disabled={disabled} onClick={more}>
          Load more · {data.meals.length} of {mealCount(data)}
        </Button>
      )}
    </section>
  );
}

// A one-food entry can carry a name of its own, such as "Lunch". Leave out
// names that only repeat part of the food.
function context(label: string, food: string) {
  const [a, b] = [label.trim().toLowerCase(), food.trim().toLowerCase()];
  return a.includes(b) || b.includes(a) ? "" : label;
}

type RowProps = EntryActions & {
  entry: Entry;
  zone: string;
  disabled: boolean;
  open: boolean;
  toggle: (open: boolean) => void;
};

function EntryRow({ entry, zone, disabled, open, toggle, ...actions }: RowProps) {
  const single = entry.items.length === 1 ? entry.items[0] : null;
  const name = entryName(entry);
  const about = single && context(entry.label, single.food);
  return (
    <div role="listitem" className="entry" data-open={(open && !single) || undefined}>
      <Item {...(single && { id: "meal-" + entry.id, tabIndex: -1 })}>
        <time className="entry-time mono" dateTime={entry.occurred_at}>
          {local(entry.occurred_at, zone).time}
        </time>
        <ItemContent>
          {single ? (
            <ItemTitle className="entry-name">{name}</ItemTitle>
          ) : (
            <Button
              id={"meal-" + entry.id}
              className="entry-name entry-toggle"
              variant="link"
              aria-expanded={open}
              onClick={() => toggle(!open)}
            >
              {name}
              <Icon name={open ? "chevron-up" : "chevron-down"} />
            </Button>
          )}
          <ItemDescription className="entry-detail">
            {single ? [single.portion, about].filter(Boolean).join(" · ") : entry.items.map((item) => item.food).join(", ")}
          </ItemDescription>
          {single && entry.notes && <ItemDescription className="note">{entry.notes}</ItemDescription>}
        </ItemContent>
        <ItemEnd className="entry-kcal mono">
          <Estimate value={entry.total_kcal} />
        </ItemEnd>
        <EntryMenu entry={entry} name={name} disabled={disabled} {...actions} />
      </Item>
      {open && !single && (
        <div className="ingredients">
          <ul>
            {entry.items.map((item, i) => (
              <li key={i}>
                <span>{item.food}</span>
                <span className="quiet">{item.portion}</span>
                <span className="mono">
                  <span className="teddy-sr-only">Estimated </span>
                  {kcal(item.kcal)}
                  <span className="teddy-sr-only"> kilocalories</span>
                </span>
              </li>
            ))}
          </ul>
          {entry.notes && <p className="note">{entry.notes}</p>}
        </div>
      )}
    </div>
  );
}

type MenuProps = EntryActions & { entry: Entry; name: string; disabled: boolean };

function EntryMenu({ entry, name, disabled, edit, repeat, remove }: MenuProps) {
  // A chosen action moves focus to its form or dialog. Only a dismissed menu returns it.
  const chosen = useRef(false);
  const choose = (action: (entry: Entry) => void) => () => {
    chosen.current = true;
    action(entry);
  };
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) chosen.current = false;
      }}
    >
      <DropdownMenuTrigger
        className="entry-menu"
        render={<Button variant="ghost" size="icon" disabled={disabled} aria-label={`Actions for ${name}`} />}
      >
        <Icon name="more" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" finalFocus={() => !chosen.current}>
        <DropdownMenuItem aria-label={"Edit " + name} onClick={choose(edit)}>
          <Icon name="edit" />
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem aria-label={`Log ${name} again`} onClick={choose(repeat)}>
          <Icon name="copy" />
          Log again
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" aria-label={"Delete " + name} onClick={choose(remove)}>
          <Icon name="trash" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type RecentProps = { entries: Entry[]; disabled: boolean; repeat: (entry: Entry) => void };

export function Recent({ entries, disabled, repeat }: RecentProps) {
  if (!entries.length) return null;
  return (
    <section aria-label="Recent foods">
      <ItemGroupLabel>Log again</ItemGroupLabel>
      <ItemGroup role="list">
        {entries.map((entry) => (
          <div role="listitem" key={entry.id}>
            <Item
              className="recent"
              render={<button type="button" disabled={disabled} onClick={() => repeat(entry)} />}
              aria-label={`Log ${entryName(entry)} again, ${kcal(entry.total_kcal)} kcal`}
            >
              <ItemContent>
                <ItemTitle>{entryName(entry)}</ItemTitle>
                <ItemDescription>
                  {entry.items.length === 1
                    ? entry.items[0].portion
                    : entry.items.map((item) => item.food).join(", ")}
                </ItemDescription>
              </ItemContent>
              <ItemEnd className="mono">{kcal(entry.total_kcal)}</ItemEnd>
              <Icon name="plus" />
            </Item>
          </div>
        ))}
      </ItemGroup>
    </section>
  );
}
