// How an engine is set up: the options a game passes to the Engine constructor.

using System;
using System.Collections.Generic;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    public sealed class EngineOptions
    {
        /// <summary>A custom source of floats in [0, 1), shared by every flow and not saved. Unset, each flow uses
        /// its own saved generator, seeded from <see cref="Seed"/>.</summary>
        public Func<double> Rng;
        /// <summary>The default seed for each flow's own generator.</summary>
        public double? Seed;
        /// <summary>The locale for string lookups; null for the bundle's default. A locale the bundle doesn't have
        /// resolves as <see cref="Engine.SetLocale"/> resolves one, and is reported ("setup"). Ignored by an
        /// IDs-only bundle, which emits beat IDs for the game to localise itself.</summary>
        public string Locale;
        /// <summary>Speak a chosen option's authored prompt back as its first beat.</summary>
        public bool ReplayPromptOnChoose;
        /// <summary>Closed captions: show caption cues in dialogue lines (default true); false strips them. Change
        /// it later with Engine.SetClosedCaptions.</summary>
        public bool ClosedCaptions = true;
        /// <summary>Keep a log of the engine's decisions, read through Engine.Log() and Flow.Log(). Off by default,
        /// so a shipped game pays nothing for it.</summary>
        public bool Log;
        /// <summary>Called with the choice's group id whenever a choice runs dry, with the log on or off.</summary>
        public Action<string> OnDryChoice;
        /// <summary>Tooling only (a bake, a test): steer every decision the flow makes on game data (see
        /// <see cref="ISteerer"/>). Never set it in a shipped game. A HotSwap replacement keeps it. Change it later
        /// with Engine.SetSteer.</summary>
        public ISteerer Steer;
        /// <summary>Called with each problem the engine reported and carried on past (see <see cref="PlayError"/>).
        /// Unset, each goes to <see cref="Engine.DefaultOnError"/>, so none is silent.</summary>
        public Action<PlayError> OnError;
        /// <summary>Called with the saved values a load put back to their defaults because they no longer fit their
        /// declarations (a stage, an enum value or a flag deleted since the save, or a value of another type). Each
        /// <see cref="LoadMisfit"/> says where it was, its name, and what the save held. Called after LoadGame,
        /// RestoreFlow, HotSwap, and each bag a flow makes that claims saved values. Unset, each goes to
        /// <see cref="Engine.DefaultOnRefit"/>.</summary>
        public Action<List<LoadMisfit>> OnRefit;
        /// <summary>The game's resolver for each host-scope token (`"world"`). Each is registered as a foreign scope:
        /// the game keeps the values and saves them. A standalone engine backs every declared token you don't bind
        /// with a bag of its own, which it saves; given <see cref="Registry"/>, it backs none, since an unbound
        /// token is the game's or another engine's to register. Tokens are case-sensitive: one the bundle doesn't
        /// declare is reported ("setup").</summary>
        public Dictionary<string, IHostScope> HostScopes;
        /// <summary>The game's one registry, holding every engine's properties except those the game keeps itself,
        /// saved once by the game. Leave null and the engine makes its own, backs `@world` itself, and carries the
        /// registry's values in SaveGame.</summary>
        public ScopeRegistry Registry;

        /// <summary>Set on a HotSwap replacement of a standalone engine: it shares its predecessor's registry but is
        /// still its own game.</summary>
        internal bool OwnsRegistry;

        /// <summary>Set on the engine a refused HotSwap load falls back on, which stands in for a replacement that
        /// has already made its set-up reports.</summary>
        internal bool SetupReported;

        /// <summary>A shallow copy (the same delegates, registry, and HostScopes dictionary).</summary>
        internal EngineOptions Copy() => (EngineOptions)MemberwiseClone();

        /// <summary>A copy on another registry, for a HotSwap replacement.</summary>
        internal EngineOptions OnRegistry(ScopeRegistry registry, bool ownsRegistry, bool setupReported = false)
        {
            var copy = (EngineOptions)MemberwiseClone();
            copy.Registry = registry;
            copy.OwnsRegistry = ownsRegistry;
            copy.SetupReported = setupReported;
            return copy;
        }
    }
}
