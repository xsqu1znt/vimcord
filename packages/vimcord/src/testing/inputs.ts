import type {
    APIApplicationCommandOption,
    APIMessage,
    APIModalInteractionResponseCallbackData,
    RESTPostAPIApplicationCommandsJSONBody
} from "discord.js";
import type { TestAttachment, TestModalValue } from "./types.js";

import { ApplicationCommandOptionType, ComponentType } from "discord.js";
import { createSnowflake } from "./payloads.js";

/** A component in raw message or modal JSON, with the fields input validation reads. */
interface RawComponent {
    type: number;
    custom_id?: string;
    disabled?: boolean;
    required?: boolean;
    min_values?: number;
    max_values?: number;
    options?: { value: string }[];
    components?: RawComponent[];
    component?: RawComponent;
    accessory?: RawComponent;
    groups?: { components?: RawComponent[] }[];
    items?: { components?: RawComponent[] }[];
}

/** Raw `resolved` data for an interaction, keyed like Discord's. */
export type Resolved = Partial<Record<"users" | "members" | "roles" | "channels" | "attachments", Record<string, unknown>>>;

/** Looks up what selected or mentioned ids refer to, as Discord resolves them. Throws for an unknown id. */
export type ResolveIds = (kind: "user" | "role" | "channel" | "mentionable", ids: readonly string[]) => Resolved;

const SELECT_KINDS = new Map<number, Parameters<ResolveIds>[0] | null>([
    [ComponentType.StringSelect, null],
    [ComponentType.UserSelect, "user"],
    [ComponentType.RoleSelect, "role"],
    [ComponentType.MentionableSelect, "mentionable"],
    [ComponentType.ChannelSelect, "channel"]
]);

const OPTION_KINDS = new Map<number, Parameters<ResolveIds>[0]>([
    [ApplicationCommandOptionType.User, "user"],
    [ApplicationCommandOptionType.Role, "role"],
    [ApplicationCommandOptionType.Channel, "channel"],
    [ApplicationCommandOptionType.Mentionable, "mentionable"]
]);

function list(values: readonly (string | undefined)[]): string {
    const named = values.filter((v): v is string => v !== undefined);
    return named.length ? named.map(v => `\`${v}\``).join(", ") : "none";
}

function fail(message: string): never {
    throw new Error(`[vimcord/testing] ${message}`);
}

/** Every component in a message or modal tree, depth-first. */
function* walk(components: readonly RawComponent[]): Generator<RawComponent> {
    for (const component of components) {
        yield component;
        if (component.components) yield* walk(component.components);
        if (component.component) yield* walk([component.component]);
        if (component.accessory) yield* walk([component.accessory]);
        if (component.groups) {
            for (const group of component.groups) {
                if (group.components) yield* walk(group.components);
            }
        }
        if (component.items) {
            for (const item of component.items) {
                if (item.components) yield* walk(item.components);
            }
        }
    }
}

function mergeResolved(target: Resolved, source: Resolved): void {
    for (const [key, entries] of Object.entries(source) as [keyof Resolved, Record<string, unknown>][]) {
        target[key] = { ...target[key], ...entries };
    }
}

function attachmentsPayload(files: TestAttachment[]): { ids: string[]; resolved: Resolved } {
    const attachments: Record<string, unknown> = {};
    const ids = files.map(file => {
        const id = createSnowflake();
        const url = file.url ?? `https://cdn.discordapp.com/attachments/test/${id}/${file.name}`;
        attachments[id] = {
            id,
            filename: file.name,
            size: file.size ?? 0,
            url,
            proxy_url: url,
            content_type: file.contentType
        };
        return id;
    });
    return { ids, resolved: { attachments } };
}

function checkChoices(label: string, component: RawComponent, values: readonly string[]): void {
    const choices = component.options?.map(o => o.value);
    if (!choices) return;
    const unknown = values.filter(v => !choices.includes(v));
    if (unknown.length) fail(`${label} has no option ${list(unknown)}; its options are ${list(choices)}`);
}

function checkCount(label: string, component: RawComponent, values: readonly string[]): void {
    const min = component.min_values ?? 1;
    const max = component.max_values ?? 1;
    if (values.length < min || values.length > max) {
        fail(`${label} takes ${min === max ? min : `${min} to ${max}`} values; got ${values.length}`);
    }
}

// --- Components ---

/** The raw `data` of a click on `customId` in `message`, checked against what Discord would let a user click. */
export function componentClickData(
    message: APIMessage,
    customId: string,
    values: string[] | undefined,
    resolve: ResolveIds
): Record<string, unknown> {
    const clickable = [...walk((message.components ?? []) as RawComponent[])].filter(
        c =>
            c.custom_id !== undefined &&
            (c.type === ComponentType.Button || c.type === ComponentType.MenuActionItem || SELECT_KINDS.has(c.type))
    );
    const component = clickable.find(c => c.custom_id === customId);
    const label = `\`${customId}\` on message ${message.id}`;
    if (!component) {
        fail(
            `Message ${message.id} has no component \`${customId}\`; its components are ${list(clickable.map(c => c.custom_id))}`
        );
    }
    if (component.disabled) fail(`${label} is disabled`);

    if (component.type === ComponentType.Button || component.type === ComponentType.MenuActionItem) {
        if (values) {
            const kind = component.type === ComponentType.Button ? "a button" : "a menu action item";
            fail(`${label} is ${kind}, so it takes no values`);
        }
        return { custom_id: customId, component_type: component.type };
    }
    if (!values) fail(`${label} is a select menu; pass the values to pick`);
    checkCount(label, component, values);

    const kind = SELECT_KINDS.get(component.type);
    if (!kind) {
        checkChoices(label, component, values);
        return { custom_id: customId, component_type: component.type, values };
    }
    return { custom_id: customId, component_type: component.type, values, resolved: resolve(kind, values) };
}

// --- Modals ---

function submitField(
    component: RawComponent,
    value: TestModalValue | undefined,
    resolved: Resolved,
    resolve: ResolveIds
): Record<string, unknown> {
    const customId = component.custom_id!;
    const label = `Field \`${customId}\``;
    const base = { type: component.type, custom_id: customId };
    const expect = (ok: boolean, kind: string) => {
        if (!ok) fail(`${label} is a ${kind}; got ${JSON.stringify(value)}`);
    };
    if (value === undefined && component.type !== ComponentType.Checkbox && component.required !== false) {
        fail(`${label} is required; pass a value for it`);
    }

    switch (component.type) {
        case ComponentType.TextInput:
            expect(value === undefined || typeof value === "string", "text input, so it takes a string");
            return { ...base, value: value ?? "" };
        case ComponentType.Checkbox:
            expect(value === undefined || typeof value === "boolean", "checkbox, so it takes a boolean");
            return { ...base, value: value ?? false };
        case ComponentType.RadioGroup:
            expect(
                value === undefined || value === null || typeof value === "string",
                "radio group, so it takes a string or null"
            );
            if (typeof value === "string") checkChoices(label, component, [value]);
            return { ...base, value: value ?? null };
        case ComponentType.ColorPicker: {
            const isColor = typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffff;
            const allowsNull = component.required === false;
            expect(
                isColor || (allowsNull && (value === undefined || value === null)),
                allowsNull
                    ? "color picker, so it takes a 24-bit RGB integer or null"
                    : "required color picker, so it takes a 24-bit RGB integer"
            );
            return { ...base, value: value ?? null };
        }
        case ComponentType.FileUpload: {
            const files = (value ?? []) as TestAttachment[];
            expect(Array.isArray(files) && files.every(f => typeof f === "object"), "file upload, so it takes attachments");
            const uploaded = attachmentsPayload(files);
            mergeResolved(resolved, uploaded.resolved);
            return { ...base, values: uploaded.ids };
        }
    }

    const values = (value ?? []) as string[];
    expect(Array.isArray(values) && values.every(v => typeof v === "string"), "select, so it takes a list of values");
    if (component.type === ComponentType.CheckboxGroup || component.type === ComponentType.StringSelect) {
        checkChoices(label, component, values);
        return { ...base, values };
    }
    const kind = SELECT_KINDS.get(component.type);
    if (!kind) fail(`${label} has component type ${component.type}, which the test Discord doesn't emulate`);
    mergeResolved(resolved, resolve(kind, values));
    return { ...base, values };
}

/** The raw `data` of a modal submit, with each field's value checked against the modal the bot showed. */
export function modalSubmitData(
    modal: APIModalInteractionResponseCallbackData,
    fields: Record<string, TestModalValue>,
    resolve: ResolveIds
): Record<string, unknown> {
    const rows = modal.components as RawComponent[];
    const known = rows.flatMap(row => (row.component ? [row.component] : (row.components ?? []))).map(c => c.custom_id!);
    const unknown = Object.keys(fields).filter(id => !known.includes(id));
    if (unknown.length) fail(`Modal \`${modal.custom_id}\` has no field ${list(unknown)}; its fields are ${list(known)}`);

    const resolved: Resolved = {};
    const field = (component: RawComponent) => submitField(component, fields[component.custom_id!], resolved, resolve);

    const components = rows.map(row => {
        if (row.component) return { type: row.type, component: field(row.component) };
        if (row.components) return { type: row.type, components: row.components.map(field) };
        return { type: row.type };
    });

    return { custom_id: modal.custom_id, components, ...(Object.keys(resolved).length ? { resolved } : {}) };
}

// --- Slash commands ---

function optionValue(
    option: APIApplicationCommandOption,
    value: unknown,
    resolved: Resolved,
    resolve: ResolveIds
): string | number | boolean {
    const label = `Option \`${option.name}\``;
    const expect = (ok: boolean, kind: string) => {
        if (!ok) fail(`${label} takes ${kind}; got ${JSON.stringify(value)}`);
    };
    const choices = "choices" in option ? option.choices?.map(c => c.value) : undefined;
    if (choices?.length && !choices.includes(value as never)) {
        fail(
            `${label} has no choice ${JSON.stringify(value)}; its choices are ${choices.map(c => JSON.stringify(c)).join(", ")}`
        );
    }

    switch (option.type) {
        case ApplicationCommandOptionType.String:
            expect(typeof value === "string", "a string");
            return value as string;
        case ApplicationCommandOptionType.Integer:
            expect(Number.isInteger(value), "an integer");
            return value as number;
        case ApplicationCommandOptionType.Number:
            expect(typeof value === "number", "a number");
            return value as number;
        case ApplicationCommandOptionType.Boolean:
            expect(typeof value === "boolean", "a boolean");
            return value as boolean;
        case ApplicationCommandOptionType.Attachment: {
            expect(typeof value === "object" && value !== null && "name" in value, "an attachment ({ name })");
            const uploaded = attachmentsPayload([value as TestAttachment]);
            mergeResolved(resolved, uploaded.resolved);
            return uploaded.ids[0]!;
        }
    }

    // Users, roles, channels, and mentionables take an id or anything with one.
    const id = typeof value === "string" ? value : (value as { id?: unknown } | null)?.id;
    expect(typeof id === "string", "an id or an object with one");
    mergeResolved(resolved, resolve(OPTION_KINDS.get(option.type)!, [id as string]));
    return id as string;
}

function leafOptions(
    options: readonly APIApplicationCommandOption[],
    input: Record<string, unknown>,
    resolved: Resolved,
    resolve: ResolveIds
): Record<string, unknown>[] {
    const unknown = Object.keys(input).filter(name => !options.some(o => o.name === name));
    if (unknown.length) fail(`No option ${list(unknown)}; the options are ${list(options.map(o => o.name))}`);

    return options.flatMap(option => {
        const value = input[option.name];
        if (value === undefined) {
            if ("required" in option && option.required) fail(`Option \`${option.name}\` is required`);
            return [];
        }
        return [{ name: option.name, type: option.type, value: optionValue(option, value, resolved, resolve) }];
    });
}

/** The raw `options` and `resolved` of a slash command run, checked against the command's registered JSON. */
export function slashCommandData(
    json: RESTPostAPIApplicationCommandsJSONBody,
    path: string[],
    input: Record<string, unknown>,
    resolve: ResolveIds
): { options: Record<string, unknown>[]; resolved: Resolved } {
    const resolved: Resolved = {};
    const options = ("options" in json ? json.options : undefined) ?? [];
    const nested = options.filter(
        o => o.type === ApplicationCommandOptionType.Subcommand || o.type === ApplicationCommandOptionType.SubcommandGroup
    );
    if (!nested.length) {
        if (path.length) fail(`/${json.name} has no subcommands`);
        return { options: leafOptions(options, input, resolved, resolve), resolved };
    }

    const [first, second] = path;
    const match = nested.find(o => o.name === first);
    if (!match)
        fail(
            `/${json.name} needs a subcommand, such as "${json.name} ${nested[0]!.name}"; it has ${list(nested.map(o => o.name))}`
        );
    if (match.type === ApplicationCommandOptionType.Subcommand) {
        if (second) fail(`/${json.name} ${first} has no subcommand \`${second}\``);
        return {
            options: [
                { name: first, type: match.type, options: leafOptions(match.options ?? [], input, resolved, resolve) }
            ],
            resolved
        };
    }

    const subcommands = match.options ?? [];
    const sub = subcommands.find(o => o.name === second);
    if (!sub) fail(`/${json.name} ${first} needs a subcommand; it has ${list(subcommands.map(o => o.name))}`);
    return {
        options: [
            {
                name: first,
                type: match.type,
                options: [
                    { name: second, type: sub.type, options: leafOptions(sub.options ?? [], input, resolved, resolve) }
                ]
            }
        ],
        resolved
    };
}
