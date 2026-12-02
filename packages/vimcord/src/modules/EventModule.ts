import type { ClientEvents } from "discord.js";
import type { Vimcord } from "@/client/index.js";
import type { ModuleContext, ModuleHookContext, ModuleOptions } from "../abstracts/AbstractModule.js";

import { AbstractModule } from "../abstracts/AbstractModule.js";

/** Overrides the `clientReady` event so there's no double client args. */
export type VimcordClientEvents = Omit<ClientEvents, "clientReady"> & { clientReady: [] };

/** `clientReady` only fires once the client is ready, so its handlers get a ready client; every other event may fire before. */
type EventReady<Event extends keyof VimcordClientEvents> = [Event] extends ["clientReady"] ? true : boolean;

type EventModuleContext<Event extends keyof VimcordClientEvents, Args extends unknown[]> = ModuleContext<
    EventReady<Event>
> & {
    args: Args;
};

type EventModuleHookContext<Event extends keyof VimcordClientEvents, Args extends unknown[]> = ModuleHookContext<
    Args,
    EventReady<Event>
> &
    EventModuleContext<Event, Args>;

/** Context passed to an `EventModule` handler for event `E`. */
export type EventContext<E extends keyof VimcordClientEvents> = EventModuleContext<E, VimcordClientEvents[E]>;

/** Options for creating an `EventModule`. */
export interface EventModuleOptions<
    Event extends keyof VimcordClientEvents = keyof VimcordClientEvents,
    Args extends VimcordClientEvents[Event] = VimcordClientEvents[Event]
> extends Omit<ModuleOptions<Args, EventModuleContext<Event, Args>, EventModuleHookContext<Event, Args>>, "name"> {
    /** Module name used in logs and `getByName()`. @default the event name */
    name?: string;
    /** Wait for the client to be ready before running. @default false */
    requiresReady?: boolean;
    /** Discord.js client event to listen for. */
    event: Event;
    /** Unregister after running once. @default false */
    once?: boolean;
}

/** Handles a Discord.js client event as a Vimcord module. */
export class EventModule<
    Event extends keyof VimcordClientEvents = keyof VimcordClientEvents,
    Args extends VimcordClientEvents[Event] = VimcordClientEvents[Event]
> extends AbstractModule<Args, EventModuleContext<Event, Args>, EventModuleHookContext<Event, Args>> {
    override moduleType: string = "Event";
    /** Discord.js client event that triggers this module. */
    readonly event: Event;
    /** Whether this module unregisters after firing once. */
    readonly once: boolean;

    constructor(options: EventModuleOptions<Event, Args>) {
        super({ requiresReady: false, ...options, name: options.name ?? options.event });

        this.event = options.event;
        this.once = options.once ?? false;
    }

    protected override createModuleCTX(args: Args): EventModuleContext<Event, Args> {
        return { client: this.client as Vimcord<EventReady<Event>>, args };
    }
}
