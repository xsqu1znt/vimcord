import type { APIModalInteractionResponseCallbackData, Interaction, Message } from "discord.js";
import type { WorkKind, WorkOutcome } from "@/utils/workTracker.js";
import type { InteractionResponse, InteractionTurn, MessageTurn } from "./types.js";

import { NoHandlerError } from "./NoHandlerError.js";
import { afterRealTime, nextMacrotask } from "./realTimers.js";

/** What a turn needs from the bot that owns it. */
export interface TurnHost {
    /** Default limit for every wait, in ms. */
    readonly timeout: number;
    /** Reads a cached bot message, after Discord created or updated it. */
    getMessage(channelId: string, messageId: string): Message;
    /** Registers a real-time timer the bot cancels on destroy. Returns its canceller. */
    schedule(ms: number, fn: () => void): () => void;
    /** Called once a turn's handlers have all finished. */
    onSettled(): void;
}

/** How the bot acknowledged an interaction, before it's turned into discord.js objects. */
export interface AckRecord {
    type: InteractionResponse["type"];
    ephemeral: boolean;
    messageId?: string;
    modal?: APIModalInteractionResponseCallbackData;
}

/** Hands out the ids pushed into it in order, one per `next()`, waiting when none is left. */
class MessageQueue {
    private readonly ids: string[] = [];
    private cursor = 0;
    private readonly waiters: ((id: string) => void)[] = [];

    push(id: string): void {
        this.ids.push(id);
        const waiter = this.waiters.shift();
        if (!waiter) return;
        const next = this.ids[this.cursor++]!;
        // The macrotask lets the code that sent the message finish, such as attaching a collector to it.
        void nextMacrotask().then(() => waiter(next));
    }

    next(host: TurnHost, describeTimeout: () => string): Promise<string> {
        if (this.cursor < this.ids.length && !this.waiters.length) {
            const next = this.ids[this.cursor++]!;
            // Even when pushed before `next()` was called, let the sender finish attaching any collector.
            return nextMacrotask().then(() => next);
        }
        return new Promise((resolve, reject) => {
            const cancel = host.schedule(host.timeout, () => {
                this.waiters.splice(this.waiters.indexOf(waiter), 1);
                reject(new Error(describeTimeout()));
            });
            const waiter = (id: string) => {
                cancel();
                resolve(id);
            };
            this.waiters.push(waiter);
        });
    }
}

/** Tracks the handlers one action started, so `done` settles exactly when they all have. */
abstract class TurnState {
    /** Whether a command or event module ran for this turn. */
    handled = false;
    /** The first error a handler threw. */
    error: Error | undefined;
    /** Whether the test read `done`, so a failure is reported there instead of from `destroy()`. */
    observed = false;
    /** Whether every handler has finished. */
    isSettled = false;
    /** Resolves once every handler has finished. Never rejects. */
    readonly settled: Promise<void>;

    private readonly pending = new Set<Promise<WorkOutcome>>();

    constructor(
        /** The message or interaction id handlers report work against. */
        readonly id: string,
        protected readonly host: TurnHost
    ) {
        this.settled = this.settle();
    }

    /** Adds work a handler started for this turn. */
    track(work: Promise<WorkOutcome>, kind: WorkKind): void {
        if (kind === "handler") this.handled = true;
        this.pending.add(work);
        void work.then(outcome => {
            if (outcome.error && !this.error) this.error = outcome.error;
            this.pending.delete(work);
        });
    }

    // Handlers report work while dispatch runs or a few microtasks later (an async collector filter), never after
    // real I/O, so a turn is settled once a macrotask passes with nothing pending.
    private async settle(): Promise<void> {
        for (;;) {
            await nextMacrotask();
            if (!this.pending.size) break;
            await Promise.all(this.pending);
        }
        this.isSettled = true;
        this.afterSettle();
        this.host.onSettled();
    }

    protected afterSettle(): void {}

    /** The rejection `done` reports, if any. */
    protected failure(): Error | undefined {
        return this.error;
    }

    get done(): Promise<void> {
        this.observed = true;
        return this.settled.then(() => {
            const failure = this.failure();
            if (failure) throw failure;
        });
    }
}

/** A message a test user posted. */
export class MessageTurnState extends TurnState implements MessageTurn {
    private readonly replies = new MessageQueue();
    private _message: Message | undefined;

    constructor(
        id: string,
        host: TurnHost,
        private readonly channelId: string,
        private readonly describeRouting: () => string
    ) {
        super(id, host);
    }

    get message(): Message {
        if (!this._message) throw new Error(`[vimcord/testing] Message ${this.id} was not delivered`);
        return this._message;
    }

    /** Sets the cached message once discord.js has built it. */
    delivered(message: Message): void {
        this._message = message;
    }

    /** Records a bot message that replies to this one. */
    replyCreated(messageId: string): void {
        this.replies.push(messageId);
    }

    protected override failure(): Error | undefined {
        if (this.error) return this.error;
        if (this.handled) return undefined;
        return new NoHandlerError(
            `[vimcord/testing] Nothing handled message ${this.id} (${JSON.stringify(this._message?.content ?? "")}). ${this.describeRouting()}`
        );
    }

    async reply(): Promise<Message> {
        const id = await this.replies.next(
            this.host,
            () =>
                `[vimcord/testing] The bot didn't reply to message ${this.id} within ${this.host.timeout}ms` +
                (this.isSettled ? "; its handlers finished without replying" : "; its handlers are still running")
        );
        return this.host.getMessage(this.channelId, id);
    }
}

/** Identifies what an interaction turn answered, for "nobody acknowledged" errors. */
export interface InteractionTarget {
    /** Short description, such as "`prompt:confirm` on message 123". */
    label: string;
    /** Explains who is listening, such as "no collector is listening on it". */
    describeListeners(): string;
}

/** A click, modal submit, or command a test user sent. */
export class InteractionTurnState extends TurnState implements InteractionTurn {
    /** Whether Discord accepted an acknowledgement, so a second one fails like it does there. */
    acked = false;
    /** The message `@original` points at, once the interaction has one. */
    original: { id: string; loading: boolean } | undefined;
    /** Resolves with this turn once the bot acknowledges it; what `click`, `submit`, and `command` return. */
    readonly acknowledged: Promise<InteractionTurn>;

    private _interaction: Interaction | undefined;
    private _response: InteractionResponse | undefined;
    private ackError: Error | undefined;
    private ackSettled = false;
    private resolveAck!: (turn: InteractionTurn) => void;
    private rejectAck!: (error: Error) => void;
    private readonly cancelAckTimer: () => void;
    private readonly followUps = new MessageQueue();
    private readonly originalWaiters: (() => void)[] = [];

    constructor(
        id: string,
        host: TurnHost,
        /** Interaction token, which webhook routes use. */
        readonly token: string,
        /** Raw interaction type, echoed back in `interaction_metadata`. */
        readonly interactionType: number,
        /** Channel the interaction came from. */
        readonly channelId: string,
        /** The user who sent it. */
        readonly userId: string,
        /** The message a component interaction came from, which `update` edits. */
        readonly componentMessageId: string | undefined,
        private readonly target: InteractionTarget
    ) {
        super(id, host);
        this.acknowledged = new Promise((resolve, reject) => {
            this.resolveAck = resolve;
            this.rejectAck = reject;
        });
        this.cancelAckTimer = host.schedule(host.timeout, () => this.failAck(this.ackError ?? this.timeoutError()));
    }

    get interaction(): Interaction {
        if (!this._interaction) throw new Error(`[vimcord/testing] discord.js didn't emit interaction ${this.id}`);
        return this._interaction;
    }

    get response(): InteractionResponse {
        if (!this._response) throw new Error(`[vimcord/testing] Interaction ${this.id} hasn't been acknowledged`);
        return this._response;
    }

    /** Sets the interaction once discord.js has built it. */
    received(interaction: Interaction): void {
        this._interaction = interaction;
    }

    private timeoutError(): Error {
        const state = this.isSettled
            ? this.error
                ? `its handlers failed: ${this.error.message}`
                : "its handlers finished without acknowledging it"
            : "its handlers are still running";
        return new Error(
            `[vimcord/testing] Nobody acknowledged ${this.target.label} within ${this.host.timeout}ms; ${this.target.describeListeners()}, and ${state}`
        );
    }

    private failAck(error: Error): void {
        if (this.ackSettled) return;
        this.ackSettled = true;
        this.cancelAckTimer();
        this.rejectAck(error);
    }

    /** Records Discord accepting the acknowledgement; `click`/`submit`/`command` resolve on the next macrotask. */
    ackAccepted(ack: AckRecord): void {
        this.acked = true;
        if (ack.type === "deferUpdate" || ack.type === "update") {
            if (this.componentMessageId) this.original = { id: this.componentMessageId, loading: false };
        }
        if (ack.messageId && (ack.type === "reply" || ack.type === "deferReply")) {
            this.original = { id: ack.messageId, loading: ack.type === "deferReply" };
        }
        this.cancelAckTimer();
        void nextMacrotask().then(() => {
            if (this.ackSettled) return;
            this.ackSettled = true;
            const message =
                ack.messageId && (ack.type === "reply" || ack.type === "update")
                    ? this.host.getMessage(this.channelId, ack.messageId)
                    : undefined;
            this._response = { type: ack.type, ephemeral: ack.ephemeral, message, modal: ack.modal };
            this.resolveAck(this);
        });
        this.originalChanged();
    }

    /** Records a failed acknowledgement. It rejects the turn once its handlers finish, unless another one succeeds. */
    ackFailed(error: Error): void {
        this.ackError ??= error;
        if (this.isSettled && !this.acked) this.failAck(error);
    }

    protected override afterSettle(): void {
        if (this.acked) return;
        const error = this.ackError ?? this.error;
        if (error) this.failAck(error);
    }

    /** Records an edit to `@original`, which takes a deferred reply out of its loading state. */
    originalChanged(): void {
        if (!this.original || this.original.loading) return;
        for (const waiter of this.originalWaiters.splice(0)) waiter();
    }

    /** Records a follow-up the bot sent. */
    followUpCreated(messageId: string): void {
        this.followUps.push(messageId);
    }

    async reply(): Promise<Message> {
        if (this._response?.type === "modal") {
            throw new Error(`[vimcord/testing] Interaction ${this.id} was answered with a modal, which has no reply`);
        }
        if (!this.original || this.original.loading) {
            await new Promise<void>((resolve, reject) => {
                const cancel = this.host.schedule(this.host.timeout, () => {
                    this.originalWaiters.splice(this.originalWaiters.indexOf(waiter), 1);
                    reject(
                        new Error(
                            `[vimcord/testing] Interaction ${this.id} got no reply within ${this.host.timeout}ms` +
                                (this.original ? " (it was deferred and never edited)" : "")
                        )
                    );
                });
                const waiter = () => {
                    cancel();
                    void nextMacrotask().then(resolve);
                };
                this.originalWaiters.push(waiter);
            });
        }
        return this.host.getMessage(this.channelId, this.original!.id);
    }

    async followUp(): Promise<Message> {
        const id = await this.followUps.next(
            this.host,
            () => `[vimcord/testing] Interaction ${this.id} got no follow-up within ${this.host.timeout}ms`
        );
        return this.host.getMessage(this.channelId, id);
    }
}
