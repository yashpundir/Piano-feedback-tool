# Scale Practice Feedback — Full Documentation

A browser tool that listens to a digital piano over MIDI, scores a two-hand scale
exercise, and returns a per-note diagnostic report.

This document covers the objective, the complete metric mathematics, what is built,
what is deliberately not built yet, and every threshold and heuristic the code uses.

**Versions.** The app as described here is **v2**. **v3** labels features that are planned but
not built (§14). `QA.md` is a dated log, so entries before 2026-12-31 call those same
features v2.

---

## Table of contents

1. [Objective](#1-objective)
2. [Design constraints and why](#2-design-constraints-and-why)
3. [The exercise](#3-the-exercise)
4. [System architecture](#4-system-architecture)
5. [MIDI input layer](#5-midi-input-layer)
6. [Hand separation](#6-hand-separation)
7. [Metrics — full mathematics](#7-metrics--full-mathematics)
8. [Report UI](#8-report-ui)
9. [Findings engine](#9-findings-engine)
10. [Data model](#10-data-model)
11. [Code map](#11-code-map)
12. [Degenerate cases and guards](#12-degenerate-cases-and-guards)
13. [Implementation status](#13-implementation-status)
14. [Roadmap](#14-roadmap)
15. [Open questions](#15-open-questions)
16. [Testing](#16-testing)
17. [Running and deploying](#17-running-and-deploying)

---

## 1. Objective

### The problem

A player practising scales alone cannot hear most of what is wrong with their playing.
Three faults in particular are effectively invisible from the bench:

- **Hand synchronisation.** A consistent 10–15 ms lag between the hands is inaudible
  as a discrete event, but it is precisely what makes a scale sound smeared rather
  than clean. Neither the player nor most teachers can reliably detect it by ear.
- **A consistently heavy finger.** The thumb is heavier than the others and tends to
  thump on crossings, but any finger can be the culprit — a weak fourth is just as
  common. Because the crescendo is *supposed* to be rising, one finger landing harder
  than its neighbours sounds plausible in context and passes unnoticed.
- **Dynamic shape.** "Start soft, grow to the top, come back symmetrically" is easy to
  state and hard to verify. Players routinely believe they executed a smooth crescendo
  when they in fact executed three jumps and a dip.

MIDI exposes all of this exactly. The instrument reports every onset time, release time
and key velocity with millisecond resolution, which means these faults are directly
measurable even though they are not audible.

### What the tool does

The player sets a tempo, plays a two-octave C major scale hands together, and gets back:

- Raw, uncalibrated metrics for timing, note accuracy, dynamics, hand sync, articulation
  and hand balance.
- A per-note strip showing *where* in the scale each fault occurred, rather than a single
  averaged number.
- At most three habits to work on, drawn from recent runs rather than the latest one alone.
- A stored history so the player can compare against their own previous runs.

### Design principle: location over magnitude

Every metric is computed per note before it is averaged. Averaging is what destroys the
location information, and location is what changes practice behaviour. "Your jitter is
0.09" tells a player nothing actionable; "your crescendo dipped at notes 4 and 9" sends
them to a specific bar.

### Non-goals so far

- **No composite 0–100 score.** Collapsing metrics in different units onto one scale
  requires anchor points, and nothing in the mathematics supplies them — they are a
  judgement about what counts as good playing, and that judgement needs real runs from
  real players to calibrate. Self-comparison against your own history needs no
  calibration and is more motivating than an absolute grade.
- **No accounts, no backend.** Sign-up is the wall that non-technical users bounce off.
- **No audio analysis.** The app never receives audio, only MIDI.

---

## 2. Design constraints and why

| Decision | Value | Reason |
|---|---|---|
| Runtime | Browser, Web MIDI API | Zero install |
| Distribution | Static site over HTTPS | Web MIDI requires a secure context |
| Backend | None | Not needed so far |
| Accounts | None | Sign-up is the drop-off point |
| Persistence | `localStorage`, JSON, manual export | No server to store anything on |
| Browsers | Chrome / Edge / Opera; Firefox with the site-permission add-on | Safari has never shipped Web MIDI |
| iOS / iPadOS | Unsupported, all browsers | All iOS browsers are WebKit underneath |
| Build step | None | Plain ES modules; deploys as-is |

### Onboarding

Exactly three steps, no more:

1. Plug in the USB cable.
2. Open the link in Chrome.
3. Click Allow.

### Unsupported-browser detection

On load the app checks `navigator.requestMIDIAccess === undefined` and, if the API is
missing, shows a plain-language message naming Chrome rather than failing silently.

---

## 3. The exercise

### Configuration

| Setting | Default | Notes |
|---|---|---|
| Scale root + mode | C major | C major only, so far |
| Octaves $n$ | 2 | 1, 2, 3, 4 |
| Target tempo | *user must set* | Required — no default is honest, and $T$ depends on it |
| Notes per beat | 2 (eighths) | 1, 2 or 4 |
| Metronome | off | Optional. One click per beat at the target tempo, every fourth accented |
| Piano sound | off | Optional. Plays the notes through the computer, for keyboards without speakers (§7.9) |
| Hand interval $\Delta$ | 12 semitones | Configurable |
| Sustain pedal | not allowed | Detected and flagged |

### Instructions shown before the run

- Hands together.
- Top note is played **once**, not twice.
- No sustain pedal.
- Start soft, grow to loudest at the top, return symmetrically.

The pedal is disallowed because sustain masks every articulation and evenness flaw —
with the pedal down, legato and timing measurements stop meaning anything.

### Note count

For $n$ octaves the ascending run is $7n + 1$ notes. Playing up and down with the top
note struck once gives

$$N = 14n + 1$$

and the peak sits at 0-based index

$$k = 7n$$

For the default $n = 2$: $N = 29$, $k = 14$.

### Pitch sequence generation

Let $\rho$ be the root MIDI pitch (C4 = 60) and $I$ the interval set of the mode. For
major:

$$I = [0, 2, 4, 5, 7, 9, 11]$$

The ascending array $A$ has length $7n+1$:

$$A_j = \rho + 12\left\lfloor \frac{j}{7} \right\rfloor + I\!\left[j \bmod 7\right], \qquad j = 0, 1, \dots, 7n$$

The full up-and-down right-hand sequence folds $A$ back on itself, skipping the repeat
of the top note:

$$P^{RH}_i = \begin{cases} A_i & 0 \le i \le 7n \\[4pt] A_{14n - i} & 7n < i \le 14n \end{cases}$$

The left hand is the right hand transposed down by the hand interval:

$$P^{LH}_i = P^{RH}_i - \Delta$$

Both hands move in the same direction (parallel motion), striking note $i$ at the same
moment. So one run produces $N$ onsets per hand, $2N$ MIDI note events in total.

### Fingering and thumb crossings

> **Dormant.** Nothing in the analysis path uses any of this. The thumb-crossing
> metric it fed was removed — see §7.5 for why — and the tables are kept only to annotate
> findings produced by the habit detector (§9). The derivation below is documented
> because the data is still correct and will be reused, not because it is live.

#### Why a one-octave array cannot simply be tiled

The finger on the root note **depends on where in the run that root falls**. Ascending
RH C major uses 1,2,3,1,2,3,4 per octave with the thumb landing on *every* octave
boundary; finger 5 appears only on the very last note of the whole run. So two octaves is

$$1,2,3,1,2,3,4,\underbrace{1}_{\text{C5}},2,3,1,2,3,4,5$$

and **not** $\ldots,4,\mathbf{5},2,3,\ldots$ — putting 5 on the joining C5 would both be
wrong fingering and, worse, hide a genuine thumb crossing at that note from the analysis.
The left hand mirrors this: 5 appears only on the lowest note, and the thumb lands on
each octave boundary.

#### Storage model

Each scale/hand stores a 7-note repeating **cycle** plus the two notes that break it:

```js
export const FINGERINGS = {
  C: { major: {
    RH: { cycle: [1, 2, 3, 1, 2, 3, 4], first: 1, last: 5 },
    LH: { cycle: [1, 4, 3, 2, 1, 3, 2], first: 5, last: 1 },
  }},
};
```

| Field | Meaning |
|---|---|
| `cycle` | Finger per scale degree when passing **through** that degree mid-run |
| `first` | Finger on the lowest note of the run (differs from `cycle[0]` for LH) |
| `last` | Finger on the highest note of the run (differs from `cycle[0]` for RH) |

The ascending fingering $F$, of length $7n+1$, is then

$$F_j = \begin{cases}
\texttt{first} & j = 0 \\[4pt]
\texttt{cycle}\!\left[\,j \bmod 7\,\right] & 0 < j < 7n \\[4pt]
\texttt{last} & j = 7n
\end{cases}$$

and is folded for the descent exactly as the pitches are, giving length $14n+1$.

This generalises to scales that break the pattern at different degrees — F major RH needs
`cycle: [1,2,3,4,1,2,3]` (thumb after the B♭), B major LH needs `first: 4` — with no code
change. Some scales may eventually need a distinct descending cycle too; see §14.

#### Deriving crossings

Crossings are **derived**, not hardcoded — a crossing is any place the finger number does
not move by exactly one:

$$C = \left\{\, j \ge 1 \;:\; |F_j - F_{j-1}| \neq 1 \,\right\}$$

This is why adding a scale means adding one table entry and nothing else. The crossing
indices are known before the player touches a key.

Worked example, C major, 1 octave, right hand. The folded fingering is

$$F = [1,2,3,1,2,3,4,5,4,3,2,1,3,2,1]$$

Differences of 1 everywhere except $j=3$ ($|1-3| = 2$, the thumb passing under on the
way up to F) and $j=12$ ($|3-1| = 2$, the third finger crossing over on the way back
down). So $C = \{3, 12\}$.

For 2 octaves the derived sets are

$$C_{RH} = \{3, 7, 10, 19, 22, 26\} \qquad C_{LH} = \{5, 8, 12, 17, 21, 24\}$$

$C_{RH}$ now correctly includes $j=7$ and $j=22$ — the ascending and descending octave
joins at C5, where the thumb crosses.

The hands cross at **different** indices, so crossings are computed per hand, never
shared.

---

## 4. System architecture

```mermaid
flowchart TD
    A[Web MIDI access] --> B[Recorder]
    B -->|note on / note off / CC64| C["Note events<br/>{pitch, velocity, onset, offset}"]
    C --> D[Hand separation<br/>onset clustering]
    D --> E[L stream]
    D --> F[R stream]
    E --> G[Index pairing]
    F --> G
    G --> H["Paired timeline τ"]
    H --> I[Timing<br/>offset / drift / jitter]
    H --> J[Hand sync<br/>bias / error]
    E --> K[Per-hand metrics<br/>dynamics / legato]
    F --> K
    E --> L[Greedy alignment<br/>vs expected sequence]
    F --> L
    I --> M[Per-note residuals]
    K --> M
    I --> N[Report]
    J --> N
    K --> N
    L --> N
    M --> N
    N --> O[localStorage history]
```

Run boundaries are explicit **Start** and **Stop** buttons rather than auto-detection
from the first and last expected note. Buttons are simpler and far less error-prone for
the target users, and they make a mistimed first note a recoverable mistake rather than
a silently corrupted run.

---

## 5. MIDI input layer

### Message handling

```js
const [status, data1, data2] = msg.data;
const type = status & 0xf0;
```

| Message | Condition | Handling |
|---|---|---|
| Note on | `type === 0x90 && data2 > 0` | Open a note: record pitch, velocity, onset |
| Note off | `type === 0x80` | Close the matching open note, record offset |
| Note off (implicit) | `type === 0x90 && data2 === 0` | **Also a note-off** |
| Sustain pedal | `type === 0xb0 && data1 === 64` | Value > 63 sets the pedal flag |

> **Note-on with velocity 0 must be treated as note-off.** Many instruments send this
> instead of `0x80`. Missing it is the single most common Web MIDI bug — notes never
> close, every offset is wrong, and legato measurement silently collapses.

### Event record

Each completed note produces:

$$\{\, \text{pitch},\ \text{velocity},\ \text{onset},\ \text{offset} \,\}$$

Onset and offset are `msg.timeStamp` in milliseconds (floating point). Velocity is the
MIDI note-on velocity, an integer in $[0, 127]$.

The app listens from the moment a piano is chosen, so the optional piano sound works during
warm-up. Notes are stored only between Start and Stop.

Open notes are tracked in a `Map` keyed by pitch. A note-off with no matching note-on
is ignored (this happens when a run starts mid-key-press). A second note-on for a pitch
already sounding overwrites the first — acceptable for scale practice, where genuine
retriggering of a held key does not occur.

Keys still held when Stop is pressed are kept, with the stop time as their offset. They
were played, and discarding them would also unbalance the two hands' note counts.

---

## 6. Hand separation

The instrument sends **one merged stream with no hand marker**. The two hands must be
separated before any per-hand or sync metric can be computed.

### Why the obvious approach fails

The natural approach — and the one originally specified — is a fixed pitch threshold at
the midpoint between the lowest expected left-hand and right-hand notes:

$$\sigma = \frac{(\rho - \Delta) + \rho}{2} = \rho - \frac{\Delta}{2}$$

$$\text{hand}(p) = \begin{cases} L & p < \sigma \\ R & p \ge \sigma \end{cases}$$

This works for a one-octave exercise and breaks for anything larger. The two hands span

$$\text{RH} \in [\rho,\ \rho + 12n] \qquad \text{LH} \in [\rho - \Delta,\ \rho + 12n - \Delta]$$

which overlap whenever

$$12n > \Delta$$

At the **default configuration** ($n = 2$, $\Delta = 12$) that condition is $24 > 12$ —
the ranges overlap across a full octave. Concretely, in C major: the right hand covers
MIDI 60–84, the left hand covers 48–72, and $\sigma = 54$. Every left-hand note at or
above 54 is misclassified as right hand — **21 of the 29 left-hand notes**. The result
is a left stream of 8 events and a right stream of 50, which trips the length-mismatch
check, discards timing and sync entirely, and reports near-zero note accuracy for a
run that may have been perfect.

The original specification flagged this as an open question requiring verification
against real playing before being hardcoded. The verification above is arithmetic and
does not need a keyboard: the approach cannot work at the default settings.

### What is implemented instead

`splitHandsByOnset` separates hands by **simultaneity** rather than absolute pitch.
Because the exercise is played hands together, each beat produces one left and one
right onset within a small time window of each other.

1. Sort all note events by onset.
2. Walk the sorted list, accumulating a cluster while

   $$t_{\text{event}} - t_{\text{cluster start}} \le w$$

   and starting a new cluster otherwise.
3. The window is scaled to the tempo and clamped:

   $$w = \operatorname{clamp}\!\left(\frac{T}{2},\ 40\ \text{ms},\ 200\ \text{ms}\right)$$

   Half a note interval is wide enough to catch a badly unsynchronised pair and narrow enough
   not to swallow the following note, as long as the player is near the tempo they set. At
   about double that tempo, neighbouring notes merge and the hands can't be separated.
4. Within each cluster of exactly two events, the **lower pitch is the left hand** and
   the higher is the right.

This is correct regardless of how far the hands' pitch ranges overlap, because it never
consults absolute pitch across beats — only the relative order of two notes struck
together.

Note that this makes the required tempo setting load-bearing in a second way: $T$ sets
the clustering window as well as the timing target.

### Fallbacks

| Cluster size | Handling |
|---|---|
| 2 | Lower pitch → L, higher → R (the normal case) |
| 1 | Classified by the fixed threshold $\sigma$ — one hand missed the beat |
| >2 | Lowest → L, highest → R; any middle events fall back to $\sigma$ |

The fixed-threshold function is retained in the codebase for exactly this fallback role.

### Known limitation

If a player's hands are consistently more than $w$ apart, clusters degrade into
singletons and the fallback threshold takes over — reintroducing the original problem.
At 80 BPM in eighths, $w = 187.5$ ms, which is far beyond any plausible hand spread, so
this is unlikely in practice. It has not been validated against a real player who
struggles badly with synchronisation, which is the one population where it might matter.

**A single missed or extra note is a separate, reproducible case.** Clustering separates
every beat where both hands played. A beat with only one note is a cluster of one, so it
falls back to $\sigma$ (54 by default), and 21 of the 29 left-hand notes lie at or above
that. If the right hand misses note 11, the left hand's lone note there is filed as a
right-hand note, the counts come out 28/29, and timing and sync are skipped. Because
streams are compared by index, the notes after the gap are also judged one position out,
which can create false dynamics and articulation findings. The report warns about this but
does not correct it. `test/demo.html` has a "one missed note" player that shows it.
Matching each note to its expected position in the scale would fix it.

### Pairing

After separation the two streams are paired index by index: $L_i$ with $R_i$. Pairing
assumes neither hand dropped a note. **If the two streams differ in length the run is
flagged and the sync-dependent metrics are skipped rather than mispaired** — a single
dropped note would otherwise shift every subsequent pair and produce confidently wrong
numbers.

---

## 7. Metrics — full mathematics

### 7.0 Notation

For hand $h \in \{L, R\}$ and note index $i \in [0, N)$:

| Symbol | Meaning | Units |
|---|---|---|
| $t_i^h$ | onset time | ms |
| $o_i^h$ | offset (release) time | ms |
| $v_i^h$ | MIDI velocity | integer $[0, 127]$ |
| $p_i^h$ | MIDI pitch | integer |
| $N$ | note count, $14n+1$ | — |
| $k$ | peak index, $7n$ | — |
| $\Delta$ | hand interval | semitones |

The **paired onset**, used wherever a single timeline is needed:

$$\tau_i = \frac{t_i^L + t_i^R}{2}$$

**Inter-onset intervals:**

$$\mathrm{IOI}_i = \tau_{i+1} - \tau_i, \qquad i \in [0, N-1)$$

**Target inter-onset interval** from the user's tempo:

$$T = \frac{60000}{\text{BPM} \times \text{notesPerBeat}} \quad [\text{ms}]$$

For 80 BPM in eighth notes: $T = 60000 / 160 = 375$ ms.

All statistics use the **population** form (dividing by $n$, not $n-1$).

---

### 7.1 Timing — three-way decomposition

**Nothing is exempt.** The turnaround note at the top is scored like every other note;
the run is expected to be metronomically even throughout. Players habitually slow down
at the turn and count it as musical, which is why it is explicitly not excused here.

The single number "how even was it" conflates three different faults that need three
different fixes. They are separated by fitting a line to the IOIs against note index:

$$\mathrm{IOI}_i \approx a + b\,i$$

Least squares, with $\bar{\imath}$ the mean index and $\overline{\mathrm{IOI}}$ the mean
interval:

$$b = \frac{\sum_i (i - \bar{\imath})(\mathrm{IOI}_i - \overline{\mathrm{IOI}})}{\sum_i (i - \bar{\imath})^2}
\qquad
a = \overline{\mathrm{IOI}} - b\,\bar{\imath}$$

Residuals — what the line does not explain:

$$r_i = \mathrm{IOI}_i - (a + b\,i)$$

The three components, each normalised by $T$ so they are dimensionless and comparable
across tempos:

$$\boxed{\ \text{offset} = \frac{\overline{\mathrm{IOI}} - T}{T}\ }
\qquad \text{signed: } + \text{ slow}, - \text{ rushed}$$

$$\boxed{\ \text{drift} = \frac{b\,(N-1)}{T}\ }
\qquad \text{signed: } + \text{ slowing}, - \text{ speeding}$$

$$\boxed{\ \text{jitter} = \frac{\sqrt{\dfrac{1}{N-1}\displaystyle\sum_i r_i^2}}{T}\ }
\qquad \text{unsigned}$$

| Component | Measures | Fix it by |
|---|---|---|
| `offset` | Playing the whole exercise at the wrong tempo | Setting the metronome and matching it |
| `drift` | Failing to hold one tempo across the run | Practising with a reference |
| `jitter` | Individual notes landing early or late | Slowing down until notes are even |

`drift` multiplies the per-note slope $b$ by the span of the run, so it reads as "the
total tempo change from first interval to last, as a fraction of one note's length."

> **Units.** $T$ is the length of one *note*, not one beat; the two are equal only at one
> note per beat. Everything divided by $T$ is therefore a fraction of a note's length, and
> the report labels it "% of a note". Earlier versions said "% of a beat", which at eighth
> notes overstated every such figure by a factor of two.

#### Why the three components exactly account for the error

The claim that they don't overlap isn't a hand-wave; it follows from the fit. Since
$a = \overline{\mathrm{IOI}} - b\,\bar{\imath}$, the fitted line can be rewritten as

$$a + b\,i = \overline{\mathrm{IOI}} + b\,(i - \bar{\imath})$$

Substituting that into $r_i = \mathrm{IOI}_i - (a + b\,i)$ and rearranging gives the
total error of each interval against the target, split into three terms:

$$\underbrace{\mathrm{IOI}_i - T}_{\text{total error}} \;=\; \underbrace{\left(\overline{\mathrm{IOI}} - T\right)}_{\text{constant} \;\to\; \textsf{offset}} \;+\; \underbrace{b\,(i - \bar{\imath})}_{\text{linear in } i \;\to\; \textsf{drift}} \;+\; \underbrace{r_i}_{\text{the rest} \;\to\; \textsf{jitter}}$$

Each term captures a different *shape* of error: one that is the same for every note, one
that grows steadily through the run, and one that is left over. And they are orthogonal
in the least-squares sense — ordinary least squares with an intercept guarantees

$$\sum_i r_i = 0 \qquad\text{and}\qquad \sum_i (i - \bar{\imath})\, r_i = 0$$

so the residuals carry no constant component and no linear trend. That is precisely what
"no double counting" means here: nothing that `offset` or `drift` already explains can
reappear inside `jitter`.

#### Why jitter is measured against the fitted line, not against $T$

This is the step that looks backwards at first glance — the residual is the difference
between real data and a line fitted *to that same data*, so what is it telling us?

The answer is that $a + b\,i$ is not an estimate of the data; it is a model of the
**systematic** part of the error. Subtracting it is what removes the systematic part, so
that what remains is only the unsystematic part — which is the definition of unevenness.

The alternative — defining jitter as the spread of $\mathrm{IOI}_i - T$ — fails on two
concrete cases:

| The player | $\mathrm{IOI}_i - T$ would say | Which is |
|---|---|---|
| Held a flawlessly even tempo, but 10% too slow throughout | Huge jitter on every note | Wrong — their notes were perfectly even. The fault is `offset`. |
| Accelerated smoothly and steadily, every note exactly on the accelerating trend | Large jitter at both ends of the run | Wrong — nothing was ragged. The fault is `drift`. |

In both cases a target-relative jitter absorbs a fault that already has its own metric,
and the three numbers collapse into three different ways of saying "something is off"
without distinguishing which thing. Measuring against the player's own trend is what
makes `jitter` answer its own question — *given the tempo you were actually playing, how
consistent were you?* — and keeps the three diagnoses independently actionable.

The quantity $\mathrm{IOI}_i - T$ is not discarded, incidentally. It is the total error
on the left-hand side of the identity above, and the report shows it indirectly: `offset`
and `drift` are precisely the two systematic slices of it.

**Signs are preserved in the report.** Rushing and dragging are different faults with
different causes, and a player told only "your timing is off by 8%" cannot act on it.
Absolute values are taken only when folding into a score (v3).

Suggested weighting within the timing sub-score: jitter heaviest, drift moderate,
offset lightest. A player who held a perfectly steady tempo that happened to be 5% slow
is in much better shape than one who averaged the right tempo while lurching.

#### Per-hand timing

The three metrics above are computed on the paired timeline $\tau$, which answers "was
the music even?". They are also computed **per hand**, on each hand's own onsets, which
answers "and if not, which hand?"

$$\text{offset}^h,\ \text{drift}^h,\ \text{jitter}^h \quad\text{from}\quad \mathrm{IOI}^h_i = t^h_{i+1} - t^h_i$$

This exists because of a fault the paired timeline attributes poorly: **one hand changing
tempo while the other holds steady.** If the left hand decelerates and the right does
not, $\tau$ averages the two, so `drift` reads roughly *half* the left hand's true drift,
while the growing asynchrony inflates `sync_error`. The fault is detected but described
as "slight drift plus ragged hands" rather than "your left hand is slowing down." The
difference

$$\text{driftDifference} = \text{drift}^L - \text{drift}^R$$

states that fault as a single signed number, and is what the finding in §9 reports.

Per-hand timing needs no pairing, so unlike the paired metrics it is still computed on a
hand-count-mismatched run.

> **The per-hand and paired numbers are not comparable, by construction.** Model each
> hand's onset as the true pulse plus independent noise of variance $\sigma_a^2$. The
> paired timeline carries
> $$\operatorname{Var}\!\left(\frac{a^L + a^R}{2}\right) = \frac{\sigma_a^2}{2}$$
> — half the variance of either hand alone, so paired jitter reads lower than per-hand
> jitter by a factor of about $\sqrt{2}$ even when nothing whatsoever is wrong. This is
> a property of averaging, not of the playing. The UI states it on screen and
> deliberately renders per-hand timing as a table rather than as bars beside the
> headline figure, because side-by-side bars would invite exactly that false comparison.
> It is also a reason to prefer $\tau$ for the headline: it is a genuinely less noisy
> estimate of the pulse.

---

### 7.2 Note correctness

The played pitch sequence $P$ is aligned against the expected sequence $E$ by **edit
distance**, per hand.

#### The four counts

Every event in the alignment is classified into exactly one of four categories, named
after the standard edit-distance operations:

| Symbol | Name | What it means musically |
|---|---|---|
| $M$ | **M**atch | The expected note was played. The only one you want. |
| $S$ | **S**ubstitution | A note was played *instead of* the expected one — a wrong note. Usually a fingering slip or a key-signature mistake (F instead of F♯). |
| $I$ | **I**nsertion | An extra note was played that isn't in the scale at all — a stumble, a brushed neighbouring key, or a doubled strike. |
| $D$ | **D**eletion | An expected note never sounded — a missed note, usually a weak 4th or 5th finger not pressing hard enough to trigger. |

The distinction matters because the three faults have different causes and different
remedies: substitutions point at knowing the scale wrong, insertions at physical
accuracy, deletions at finger strength. A single accuracy percentage would collapse all
three into "you played 93% of it right," which tells the player nothing about what to
practise.

$$\text{accuracy} = \frac{M}{M + S + I + D}$$

> **Do not compare index by index.** One inserted note desynchronises everything after
> it and reports a near-zero score for a nearly-correct run — the single most damaging
> possible bug in this class of tool, because it punishes the player hardest exactly
> when they are closest to right.

**In use now: a greedy left-to-right matcher with one-step lookahead.** At each position, if the
expected and played pitches agree it is a match; otherwise the aligner looks one step
ahead to decide which of three things happened:

| Lookahead condition | Classification | Action |
|---|---|---|
| $E_{e} = P_{p+1}$ only | Insertion — an extra note was played | advance $p$ |
| $E_{e+1} = P_{p}$ only | Deletion — an expected note was skipped | advance $e$ |
| both or neither | Substitution — a wrong note | advance both |

Any remaining expected notes at the end count as deletions; any remaining played notes
count as insertions.

$M$, $S$, $I$ and $D$ are reported **separately as well as** the ratio, for the reasons
in the table above.

Each hand is aligned against its own expected sequence, then the four counts are summed
across hands for the headline number.

---

### 7.3 Dynamics

This is the point of the exercise, and it carries the heaviest weight in the planned
composite score.

#### Why the target is linear in velocity

The goal is linear *perceived loudness*, but the app never receives audio and so cannot
measure loudness. Manufacturers already tune the velocity→amplitude curve so that
playing feels natural, which absorbs most of the ear's compression. Velocity is
therefore the best available proxy.

This is **hardcoded, with no target-curve setting exposed**. A knob whose correct value
the user cannot possibly know is worse than no knob.

#### Ideal triangle

Normalised target, rising linearly to 1 at the top note and falling symmetrically:

$$u_i = \begin{cases} \dfrac{i}{k} & i \le k \\[10pt] \dfrac{N - 1 - i}{N - 1 - k} & i > k \end{cases}$$

$u_i$ is the **target loudness of note $i$ on a 0-to-1 scale**, where 0 is the player's
softest note and 1 their loudest. It is deliberately unitless rather than in MIDI
velocity: the app does not prescribe *how* loud to play, only the shape the loudness
should trace. Reading the two branches:

- **Going up** ($i \le k$): $i/k$ counts what fraction of the way to the peak you are.
  At the first note $u_0 = 0/k = 0$; at the peak $u_k = k/k = 1$.
- **Coming down** ($i > k$): $(N-1-i)$ counts how many notes remain before the end, and
  $(N-1-k)$ is how many notes the descent contains in total — so the ratio falls from
  just under 1 back to 0 at the final note.

Both branches are straight lines, so $u$ traces a symmetric triangle peaking at $k$.
Worked values for the default $N = 29$, $k = 14$:

| $i$ | Branch | $u_i$ | Meaning |
|---|---|---|---|
| 0 | $0/14$ | 0.000 | softest note, start of the crescendo |
| 7 | $7/14$ | 0.500 | halfway up |
| 13 | $13/14$ | 0.929 | one note below the top |
| 14 | $14/14$ | **1.000** | the peak — loudest note |
| 15 | $(28-15)/14 = 13/14$ | 0.929 | first note of the descent, mirroring $i=13$ |
| 21 | $(28-21)/14 = 7/14$ | 0.500 | halfway down, mirroring $i=7$ |
| 28 | $(28-28)/14 = 0/14$ | 0.000 | softest again, end of the diminuendo |

Note the symmetry: $u_{13} = u_{15}$ and $u_7 = u_{21}$. That is the "return
symmetrically" instruction expressed numerically.

$u$ is used in two places: directly in the dynamics score below, and rescaled into velocity
units as $\hat{v}_i = \min v + u_i(\max v - \min v)$ for the per-note residuals in §7.5.

#### Dynamics score

The way up (notes $0..k$) and the way down (notes $k..N-1$) are scored separately, then
averaged. The top note belongs to both. For each half $h$:

$$\boxed{\ \text{score}_h = \max(0,\ r_h) \cdot \min\left(1,\ \frac{\text{range}_h}{30}\right) \ }
\qquad \text{score} = \tfrac12(\text{score}_\text{up} + \text{score}_\text{down})$$

- $r_h$ is the Pearson correlation between the velocities and $u$ in that half: did loudness
  move steadily in the right direction? It is 0 if the velocity never changes.
- $\text{range}_h$ is loudest minus softest in that half: was the change big enough?

A half with fewer than three notes (an abandoned run) is left out.

This replaced $1 - \text{mean}\lvert\tilde{v}_i - u_i\rvert$, the average distance from the triangle
after stretching the player's own range to fill 0 to 1. That measure could not fail anyone.
Medians of 1,000 simulated runs per row, $N = 29$:

| Playing | Old | New |
|---|---|---|
| Every note equally loud | 52% | 0% |
| Loud, soft, loud | 48% | 0% |
| Flat, with one soft and one loud note | 72% | 5% |
| Random within 55–70 | 65% | 3% |
| Slight rise and fall, 55–70 | 86% | 42% |
| Grows throughout, never fades | 66% | 42% |
| Clear rise and fall, 40–90, slightly uneven | 93% | 97% |

Rescaling the old score so flat playing gave 0 was tried and rejected: flat playing with two
odd notes still got 42%. The halves are separate because, over the whole run, growing
steadily and never fading correlates at zero, though half the job was done.

#### Dynamic range — absolute

$$\boxed{\ \text{range} = \max_i v_i - \min_i v_i \ }$$

Below 30 velocity units (`MIN_RANGE`) the player is not really doing the exercise, so the
report always shows a warning above the findings. The 30 is a judgement, not a calibrated value.

#### Reversals and lumpiness

These work on consecutive differences rather than correlations — simpler, and the output
is a note index the player can act on.

$$d_i = v_{i+1} - v_i \qquad
s_i = \begin{cases} +1 & i < k \\ -1 & i \ge k \end{cases}$$

> **$i$ here indexes a step, not a note.** $d_i$ is the move *from* note $i$ *to* note
> $i+1$, so there are $N-1$ of them, numbered $0$ to $N-2$. $s_i$ is the sign that move
> should have. This is worth stating explicitly because the boundary at $i = k$ reads as
> an error otherwise:
>
> | Step | Is the move | Expected | Why |
> |---|---|---|---|
> | $i = k-1$ | note $k-1 \to$ note $k$ | $s_{k-1} = +1$ | the last rising move, climbing *into* the peak |
> | $i = k$ | note $k \to$ note $k+1$ | $s_k = -1$ | the first falling move, coming *out of* the peak |
>
> So the peak note is still approached by a rising step, as it must be — $s_k = -1$
> describes the step that *leaves* the peak, not the one that reaches it. The peak itself
> is never assigned a sign, because a note doesn't have a direction; only a move between
> two notes does.

$$\boxed{\ \text{reversals} = \left\{\, i : \operatorname{sign}(d_i) \neq s_i \,\right\} \ }$$

The **step indices are recorded, not just the count** — that set is what becomes a
note-level finding. When reporting to the player, a reversal at step $i$ means the note
that is out of line is note $i+1$ (0-based), displayed as note $i+2$ in the 1-based
numbering a player counts in.

A flat step ($d_i = 0$) counts as a reversal, since $\operatorname{sign}(0) = 0$ matches
neither $+1$ nor $-1$; a plateau in a passage that should be continuously growing is a
genuine deviation.

#### Both halves of the arch are covered

`reversals` and `lumpiness` apply across the whole run, not just the crescendo:

| Where | A reversal means | Reported as |
|---|---|---|
| $i < k$ (crescendo) | the step fell when it should have risen | "your crescendo dipped at note …" |
| $i \ge k$ (diminuendo) | the step rose when it should have fallen | "your diminuendo got louder instead of softer at note …" |

These are opposite faults and are worded separately in §9 — a swell during the
diminuendo is not a "dip," and calling it one would send the player looking for the wrong
thing.

#### Lumpiness and its two divisions

$$\mu_d = \frac{1}{N-1}\sum_i |d_i|
\qquad
\boxed{\ \text{lumpiness} = \frac{\overbrace{\dfrac{1}{N-1}\displaystyle\sum_i \Big| \,|d_i| - \mu_d\, \Big|}^{\text{(a) mean absolute deviation of step size}}}{\underbrace{\mu_d}_{\text{(b) mean step size}}} \ }$$

The two divisions do unrelated jobs, and both are needed:

- **(a) $\div (N-1)$ makes it an average.** It turns a sum into a per-step mean so the
  figure doesn't simply grow with the length of the run — otherwise a 4-octave scale
  would score as lumpier than a 1-octave scale purely for having more notes.
- **(b) $\div \mu_d$ makes it relative.** Without it, lumpiness would be in velocity
  units and would scale with the *size* of the crescendo. A player growing 60 units in
  steps of about 4 with ±2 wobble, and a player growing 15 units in steps of about 1
  with ±0.5 wobble, are equally uneven — but the first one's absolute deviation is four
  times larger. Dividing by the mean step makes both read the same.

This is the same construction as a coefficient of variation: a measure of spread divided
by a measure of central tendency, giving a dimensionless ratio. $\text{lumpiness} = 0$
means every step was exactly the same size; $0.5$ means a typical step differed from the
average step by half the average step.

Keeping it relative is also what stops it **double-counting with `range`**. Size of
crescendo is already covered by the range part of the dynamics score; if lumpiness were absolute, a bigger crescendo
would automatically look lumpier and the two metrics would partly measure the same
thing. The same separation-of-concerns logic as the timing decomposition in §7.1.

**`reversals` catches dips** — the crescendo went backwards. **`lumpiness` catches
uneven step sizes** — the crescendo happened in jumps rather than smoothly. These are
different faults and neither implies the other: a player can crescendo monotonically in
three lurches (no reversals, high lumpiness) or grow in perfectly even steps with one
dip (one reversal, low lumpiness).

> **Known limitation.** Lumpiness pools the steps of both halves into a single $\mu_d$,
> so an *asymmetric* arch — a fast crescendo and a gradual diminuendo — registers as
> lumpy even when each half is internally perfectly smooth. Arguably that is correct,
> since the exercise does instruct a symmetric return; but it is conflated with
> within-half unevenness, so the metric cannot distinguish "jerky throughout" from
> "smooth but lopsided." Computing lumpiness per half, plus a separate symmetry ratio
> $\mu_d^{\text{asc}} / \mu_d^{\text{desc}}$, would separate them. Not yet implemented.

All dynamics metrics are computed **per hand**.

---

### 7.4 Hand synchronisation

Signed error per note pair:

$$e_i = t_i^L - t_i^R \qquad [\text{ms}]$$

$$\boxed{\ \text{sync\_bias} = \frac{1}{N}\sum_i e_i \ } \qquad \text{signed}$$

$$\boxed{\ \text{sync\_error} = \sqrt{\frac{1}{N}\sum_i e_i^2} \ } \qquad \text{unsigned}$$

`sync_bias` says *which hand systematically leads*; negative means the left hand fires
first. `sync_error` is overall tightness regardless of direction.

**The sign is the valuable part.** The bias is almost always in the same direction for a
given player, and that consistency is the useful finding — it points at a specific,
correctable habit rather than at general sloppiness.

This is a **headline feature**. At ~10 ms magnitudes it is inaudible to the player and
to most teachers as a discrete event, but it is exactly what makes a scale sound smeared
rather than clean.

---

### 7.5 Per-note residuals

Each note's deviation from where it should have been. These feed the per-note strip
(§8), and are the raw material for the habit detector (§9).

$$\hat{v}_i = \min_j v_j + u_i\left(\max_j v_j - \min_j v_j\right)$$

That is the ideal triangle from §7.3, rescaled to the player's own dynamic range. Then:

$$\mathrm{vres}_i = v_i - \hat{v}_i \qquad [\text{velocity units}]$$

$$\mathrm{tres}_i = r_i = \mathrm{IOI}_i - (a + b\,i) \qquad [\text{ms}]$$

The timing residuals are reused directly from [§7.1](#71-timing--three-way-decomposition).
Since the hands play together there is one shared timing residual sequence, while the
velocity residuals are per hand.

**Measure residuals, not raw values.** Velocity is *supposed* to be rising through the
crescendo, so a loud note proves nothing on its own — only loud *relative to where the
crescendo should have been at that point* means anything.

> **What the ideal is at the endpoints, and the bias this creates.** Because the ramp is
> anchored to the player's own extremes, $\hat{v}_0 = \min_j v_j$ exactly, and
> $\hat{v}_k = \max_j v_j$ exactly. So the ideal for the **first** note is "your quietest
> note of the whole run" — not whatever you happened to play first.
>
> That is deliberate, and it carries real information: in a correct triangle the first
> note *is* the quietest. If note 1 shows a positive residual, it means you played
> something quieter later on, so your crescendo did not actually start from the bottom.
>
> It does, however, make three positions structurally one-sided, which is worth knowing
> before reading too much into them:
>
> | Position | Ideal is | Residual can only be |
> |---|---|---|
> | first note | the run's minimum | $\ge 0$ |
> | peak note $k$ | the run's maximum | $\le 0$ |
> | last note | the run's minimum | $\ge 0$ |
>
> A least-squares fit of the triangle — the same treatment §7.1 gives timing — would
> remove the bias and make the residuals sum to zero, at the cost of an ideal line no
> longer passing through the player's actual extremes. Worth revisiting in v3; the
> min/max anchoring is simpler to explain and the bias only affects three of 29 notes.

#### Removed in v1: fingering-derived thumb-crossing bumps

Earlier versions derived thumb-crossing indices $C$ from a hardcoded fingering table and
reported how much worse those notes were than the rest:

$$\text{bump}_v = \frac{1}{|C|}\sum_{i \in C} \mathrm{vres}_i \;-\; \frac{1}{|\bar{C}|}\sum_{i \notin C} \mathrm{vres}_i$$

**This was removed, and should not be reinstated in this form.** The reasoning, raised by
a contributor who plays with non-standard fingering adapted for range-of-motion
limitations:

1. **The fingering is an assumption, and it can be wrong.** A player who does not use the
   standard fingering receives confident findings about notes their thumb never touched,
   and silence about the notes it did. Worse, a player may not know whether their own
   fingering is standard, so the error is undetectable from their side and unfixable by
   configuration.
2. **It made the app blind to every non-thumb fault.** Pre-filtering to crossings means
   the only fault that can ever be found is a thumb fault. A weak fourth finger — probably
   the most common dynamics problem in piano playing, the fourth being the least
   independent — was structurally invisible.
3. **Detection does not need the fingering.** Unevenness is observable; fingering is not.
   If the thumb lands heavy, the notes where it lands show elevated residuals on their
   own, whatever notes those happen to be. The method can *discover* the crossings rather
   than assume them.

The replacement is the habit detector, now built (§9): aggregate each note position's
residual across runs and flag positions that are both large and repeated. Fingering
returns only as an optional, hedged *annotation* on such a finding ("these are where the
thumb typically crosses in this scale"), never as a filter on what is measured. The
tables and `deriveCrossings` remain in `src/scale.js`, dormant and marked as such.

#### One thing from the old design that must survive into the new one

The removed metric was a **contrast** — crossing notes against everything else — rather
than a raw average of crossing residuals, and that choice was correct for a reason that
still applies.

$\hat{v}$ is anchored to the player's min and max only at the endpoints, so the middle is
free to deviate and $\sum_i \mathrm{vres}_i \ne 0$ in general. A player whose crescendo
bulges above the straight ramp has *every* mid-run note sitting high:

| Player | $\mathrm{vres}$ at a given note | $\mathrm{vres}$ elsewhere | Raw reading | Contrast |
|---|---|---|---|---|
| Convex crescendo, even touch | +6 | +6 | "this note is 6 units loud" ✗ | **0** ✓ |
| Straight crescendo, one heavy note | +9 | 0 | "this note is 9 units loud" ✓ | **+9** ✓ |
| Convex crescendo **and** heavy note | +15 | +6 | "this note is 15 units loud" ✗ | **+9** ✓ |

In the first case nothing is wrong with that note — the crescendo's *shape* is off, and
the dynamics score already covers exactly that. Reporting the raw residual would invent a per-note
fault that does not exist, and in the third case would overstate a real one.

**So the consistency detector must compare each position against the rest of its own run,
not against zero.** This applies to every metric the detector is extended to, not just
dynamics: the same common-mode problem arises for timing residuals when a player drifts.

### 7.6 Legato / articulation

The gap between the release of one note and the onset of the next, within one hand:

$$g_i = t_{i+1} - o_i \qquad [\text{ms}]
\qquad
\tilde{g}_i = \frac{g_i}{T}$$

| Value | Meaning |
|---|---|
| $\tilde{g}_i < 0$ | Overlap — notes blur together |
| $\tilde{g}_i \approx 0$ | Legato — the target for scale practice |
| $\tilde{g}_i > 0$ | Detached, choppy |

#### Why divide by $T$ here too

Same reason as §7.1: a gap only means something relative to how long a note has. 30 ms of
silence is a fifth of the note's space at a fast tempo and three per cent of it at a slow
one — the same millisecond figure describes choppy playing in one case and seamless
playing in the other. Dividing by $T$ expresses the gap as a fraction of the note-to-note
interval, so one number means one musical thing at every tempo, and runs at different
tempos stay comparable in the history.

**This does not make the number small.** A scale note's duration is naturally on the
order of $T$ itself, so $\tilde{g}$ is the *fraction of a note's length* by which the release was
early or late — a comfortable 0 to ±0.3, not a vanishing quantity. At 80 BPM in eighths
($T = 375$ ms):

| You hold each note for | $g_i$ | $\tilde{g}_i$ | Sounds |
|---|---|---|---|
| $1.20\,T$ | −75 ms | **−0.20** | mushy, notes piling onto each other |
| $1.05\,T$ | −19 ms | **−0.05** | smooth, just-connected — pianistic legato |
| $1.00\,T$ | 0 ms | **0.00** | exact legato, the nominal target |
| $0.95\,T$ | +19 ms | **+0.05** | barely detached, still reads as legato |
| $0.90\,T$ | +38 ms | **+0.10** | audibly detached |
| $0.80\,T$ | +75 ms | **+0.20** | clearly choppy |

Which is why the §9 thresholds sit at $+0.3$ (detached) and $-0.2$ (overlapping), and the
§8 chart divides by 0.5: the working range is about $\pm 0.3$.

Three numbers are computed per hand, and all three are needed — no two of them cover the
ground:

$$\boxed{\ \text{articulation} = \frac{1}{N-1}\sum_i \tilde{g}_i \ } \qquad \text{signed: which way you lean}$$

$$\boxed{\ \text{articulation\_abs} = \frac{1}{N-1}\sum_i \left| \tilde{g}_i \right| \ } \qquad \text{unsigned: how far from legato}$$

$$\boxed{\ \text{articulation\_var} = \sqrt{\frac{1}{N-1}\sum_i \left(\tilde{g}_i - \overline{\tilde{g}}\right)^2} \ } \qquad \text{spread: how consistently}$$

> **The score uses `articulation_abs`, not the signed mean.** Note the difference between
> $\left|\frac{1}{N-1}\sum \tilde{g}_i\right|$ (the size of the average) and
> $\frac{1}{N-1}\sum \left|\tilde{g}_i\right|$ (the average of the sizes). The first
> cancels opposite faults to ≈0 and would score a run that overlaps as much as it gaps as
> flawless legato; the second cannot cancel, because every deviation counts as a positive
> distance regardless of direction. The signed mean is still reported — it says which way
> the player tends, which is actionable — but it does not drive the score.

#### Reading the mean — and what it hides

`articulation` is signed, so positive means the run was **detached on balance** and
negative means it was **overlapped on balance**. But "on balance" is doing real work
there: it is a mean, so **opposite faults cancel.** A player who overlaps badly through
the first octave and chops through the second can average out to $\approx 0$ and appear
to have textbook legato.

That is precisely why `articulation_var` exists, and why the mean must never be read
alone.

#### Reading the variance

**What it is, in plain terms.** A 29-note run has 28 gaps between consecutive notes (per
hand). At each one you either held too long (overlap), let go too early (gap), or released
right on time. `articulation` averages those 28 values; `articulation_var` measures **how
much they differ from each other.** It is stored as `varL` and `varR` — the same number
computed separately for each hand; the suffix is only which hand.

The analogy that makes the pair obvious is shots at a target:

| | Target equivalent | Legato equivalent |
|---|---|---|
| mean | where your shots are **centred** — left of the bullseye, right of it, or on it | whether you tend to overlap, detach, or sit on exact legato |
| var | how **scattered** the shots are around that centre | how much your note-to-note release varies |

You can be perfectly centred and still scattered all over the target. That is the whole
point: those are independent facts, and only `var` carries the second one.

The clearest case — two players whose means are identical:

| | The 28 gaps look like | mean | var | Actually sounds |
|---|---|---|---|---|
| Player A | 0, 0, 0, 0, … | 0 | **0** | genuinely smooth |
| Player B | −0.2, +0.2, −0.2, +0.2, … | 0 | **0.2** | alternately glued together and chopped short |

Same mean. Completely different playing. `var` is the only thing that separates them.

Rough magnitudes, in the same "fraction of a note" units as everything else in §7.6:

| `var` | Means |
|---|---|
| ≈ 0.00 | every gap near-identical — machine-like consistency |
| ≈ 0.05 | gaps vary slightly; normal, unremarkable |
| ≈ 0.15 | noticeably erratic — the finding fires around here |
| ≈ 0.25 | all over the place; some notes glued, others clipped |

Because the mean and the var are in the same units, they can be compared directly, which
gives the pair a 2×2 reading:

| mean | var | Diagnosis |
|---|---|---|
| $\approx 0$ | low | True, consistent legato — the target |
| $\approx 0$ | **high** | **Overlaps and gaps cancelling out.** Looks perfect by the mean alone; this is the case the mean cannot see |
| $+0.2$ | low | Uniformly detached — a consistent, deliberate-sounding touch. Not the exercise's goal, but controlled |
| $+0.2$ | high | Detached *and* erratic |

A useful rule of thumb: **if `var` exceeds $|\text{mean}|$, inconsistency is the bigger
problem than touch** — the fault to practise is evenness of release, not whether to play
more or less connected.

Being a standard deviation, it is outlier-sensitive in the same way as `jitter` (§7.1):
one note held oddly long will dominate it.

**Where it appears.** The spread is the "Connection consistency" metric in the report. It also
drives a single-run finding and a habit (§9), so the one fault the mean cannot see is reported.

#### A caveat on the input data

$g_i$ depends on note-**off** timestamps, which are less reliable than note-on: key-release
sensing varies between instruments and is generally less precise than strike sensing. And
sustain pedal use invalidates the metric completely, since the damper stays up after the
key returns — which is why §7.8 flags pedalled runs rather than reporting their legato as
if it meant something.

Computed per hand.

---

### 7.7 Hand balance

$$\boxed{\ \text{balance} = \frac{1}{N}\sum_i v_i^L \;-\; \frac{1}{N}\sum_i v_i^R \ } \qquad [\text{velocity units}]$$

**Negative means the left hand is systematically weaker**, which is the common case.
The per-note difference is also exposed for the strip visualisation.

---

### 7.8 Pedal

The pedal is not permitted for this exercise, because sustain masks every articulation
and evenness flaw. CC 64 is watched throughout the run, and any value $> 63$ sets the
flag.

The run is flagged prominently:

> Sustain pedal detected — articulation and evenness scores are unreliable for this run.

**The run is not silently discarded.** The player still gets their report; they are told
which parts of it not to trust.

### 7.9 Piano sound (not a metric)

Off by default, since most keyboards make their own sound. When on, notes play from the
moment a piano is chosen, so the player can warm up and set the volume before a run.

- **It cannot change a score.** Scoring uses the timestamps on the MIDI messages. Hearing
  notes late can still make someone *play* differently, so the screen advises against Bluetooth.
- **Loudness** is $(v/127)^{1/0.6}$. Heard loudness grows roughly as amplitude$^{0.6}$, so equal
  steps in velocity sound equal, matching the linear target in §7.3.
- **Three recordings per note** (soft to 50, medium to 80, then loud), matched in loudness
  so that only the tone changes from one to the next.
- **Every recording is cut at its first sound.** The originals began with 5 to 15 ms of silence,
  varying by note, which would have made even playing sound uneven.
- **Size:** 69 files, 3.9 MB, downloaded only when switched on. Decoded, they take roughly
  130 MB of memory.

Source, licence and changes are in `samples/README.md`; `tools/make-samples.py` rebuilds them.

---

## 8. Report UI

The page opens with the findings (§9), so the most useful lines come first, followed by the
layers below, each answering a different question. Reliability flags sit above everything.

### Reading help

Three levels, none of which removes any detail:

- **Tooltips** on every headline metric, spider-chart point, strip cell and chart position.
  Each line holds one idea; a line break in the text starts a new line, and a blank line
  starts the notes, shown below a divider (`src/tooltip.js`).
- **A plain status** beside each number: On track, Getting there or Needs work. These are
  the cuts described under Layer 2, so they are equally uncalibrated.
- **"How do I read this?"**, top right, which walks through the report in 14 steps,
  highlighting each part and explaining it with the player's own numbers.

All wording and values for the headline metrics come from one place,
`src/metric-info.js`. If a formula changes in §7, its description there must change too.

### Layer 1 — composite score

*Am I improving?*

**The single number is planned for v3 and not implemented.** See [§14](#14-roadmap). In its place,
"Your progress" shows one small chart per headline metric over the last 20 full runs, on
the spider chart's scale. "Improving" or "Slipping" appears once there are six measured
runs, and only if the median of the last three (so one odd run can't decide it) differs from the
mean of the earlier ones by more than both 0.05 and the standard deviation of those earlier runs. This compares the
player with themselves, so it needs no calibration.

**Metronome runs are left out of timing evenness, tempo and connection consistency**, both
here and in the matching habits (§9: evenness, tempo, drift, consistency). The click steadies
the pulse, so switching it on would otherwise read as "Improving". The run's own report still shows all three figures, with
"metronome on" in the run details line and a note in those three tooltips. Everything else counts:

| Metric | Does a steadier pulse move it? |
|---|---|
| Evenness, tempo, drift | Directly: they measure the pulse |
| Hand sync | No. It compares the hands with each other. In simulation it stayed at 83% while evenness went from 88% to 44% |
| Connection | Barely, so it counts. At worst 80% to 79% for a somewhat shaky pulse (15 ms) and 74% for a very shaky one (30 ms), about the 5 points "Improving" needs |
| Consistency | Not if keys are released relative to the next note; but if each is held for a fixed time, 84% to 76% (15 ms) and 60% (30 ms). Enough to show a false "Improving", so left out |
| Accuracy, dynamics, balance | No: none of them uses timing |

This is about the arithmetic only. A click could also change how someone plays, for example
by taking their attention, which needs real players to test.

This is not a repeat of "What to work on": that section says what to fix, and this one says
whether fixing it is working. It also shows metrics with no fault to report.

### Layer 2 — spider chart and numbers

> **What is known and what is guessed.** The *edge* needs no data. It is fixed by the
> exercise: every note right, 0 ms between hands, perfectly even spacing. What needs data is
> everything short of it: how far from perfect is still good playing. The divisors below
> decide how fast a point moves inwards, and those, with the label cut-offs, are guesses
> until they are calibrated against real players (§14, v3.1). Spokes are therefore not
> comparable with each other: 80% on one is not "as good as" 80% on another.

*What kind of problem do I have?* Timing vs dynamics vs sync vs legato vs balance.

A spider chart with one spoke per metric, beside a list of the raw values in their own
units. The distance from the centre is a display fraction, **not** a calibrated score, so the player can see
at a glance which family of problem dominates without the app pretending to a precision
it has not earned:

| Metric | Raw value shown | Distance from centre |
|---|---|---|
| Note accuracy | $\text{accuracy}$ as % | $\text{accuracy}$ |
| Timing evenness | jitter as % | $1 - \text{jitter} / 0.2$ |
| Tempo | signed offset as % | $1 - \lvert\text{offset}\rvert / 0.2$ |
| Hand sync | error in ms | $1 - \text{sync\_error} / 50$ |
| Dynamics | mean dynamics score of the two hands as % | $\text{score}$ (§7.3) |
| Note connection | $\overline{\text{articulation\_abs}}$ across hands, shown as % of a note | $1 - \overline{\text{abs}} / 0.5$ |
| Connection consistency | $\overline{\text{articulation\_var}}$ across hands, shown as ± % of a note | $1 - \overline{\text{var}} / 0.3$ |
| Hand balance | which hand is softer, and by how many velocity units | $1 - \lvert\text{balance}\rvert / 30$ |

Fractions are clamped to $[0,1]$ and marked olive above 70%, amber above 40%, red below.
Note accuracy is stricter, olive from 95% and amber from 85%: under the shared cuts, 17 bad
notes out of 58 read "On track".
A metric that was not measured gets no point and the outline breaks around it; drawing it
at the centre would report a fault nobody measured. The enclosed *area* means nothing: it
depends on the order of the spokes.
These divisors are display conveniences chosen for legibility, **not** empirical anchors.

### Layer 2b — per-hand timing drill-down

*And if the timing was off, which hand?* A plain table of each hand's offset, drift and
jitter, plus the signed drift difference and a one-line reading of it ("your left hand is
losing tempo relative to the other over the run").

Rendered as a table rather than bars, and carrying an on-screen note that these figures
don't line up with the headline jitter — see the $\sqrt{2}$ caveat in §7.1. Showing them
as bars next to the combined figure would imply a comparison that is meaningless.

### Layer 3 — the per-note strip

*Where exactly?* One cell per note, laid out left to right in playing order, one row per
metric family, with the note names labelled above.

| Row | Cell value | Green | Amber | Red |
|---|---|---|---|---|
| Timing | $\lvert r_i \rvert / T$ | $< 0.05$ | $< 0.15$ | $\ge 0.15$ |
| Loudness, right | $\lvert \mathrm{vres}_i^R \rvert$ | $< 8$ | $< 20$ | $\ge 20$ |
| Loudness, left | $\lvert \mathrm{vres}_i^L \rvert$ | $< 8$ | $< 20$ | $\ge 20$ |
| Hand sync | $\lvert e_i \rvert$ ms | $< 10$ | $< 25$ | $\ge 25$ |

Hovering a cell reveals that note's raw numbers. Cells with no available value (the
final note has no following interval; a skipped metric on a flagged run) render grey.

**This is the layer that changes practice behaviour.** Every metric is computed per note
before being averaged, so the location information already exists — averaging is what
throws it away.

29 cells (2 octaves) fits comfortably at 680 px. Beyond about 4 octaves the strip should
wrap to a second line; today it scrolls horizontally instead.

### Velocity chart

A line chart of velocity against note index, both hands on the same axes, with **one**
dashed ideal triangle across them. This is the most legible single view of the dynamics
goal — the player sees their crescendo and the intended crescendo in the same picture.

Drawn as SVG at its card's width, and redrawn on resize. It must be rendered while the
report is visible, because a hidden card has no width to measure. Right hand is olive and
left is plum: olive with a red or terracotta fails for red-green colour blindness.

> **Why one ideal line and not one per hand.** The metric rescales the ideal ramp to each
> hand's own min and max, so drawing both produced two dashed lines at slightly different
> heights — which reads as though the hands had different targets. They do not: the
> prescribed shape is identical for both, and the hands are meant to be balanced anyway
> (§7.7). The chart therefore draws a single reference from the pooled min and max across
> both hands.
>
> The trade-off, stated plainly: the dynamics score is still computed **per hand** against that
> hand's own rescaled ramp, so a uniformly quieter hand will sit below this single
> reference line without necessarily having a shape problem. That offset is what the
> `balance` metric measures, and the dynamics score in Layer 2 is the
> number to trust for shape. The line is a visual reference, not the metric.

---

## 9. Findings engine

"What to work on" opens the report with at most **three** items. Three is a deliberate
ceiling: a player told eight things about their scale will act on none of them.

There are two engines. The report leads with **habits** (`src/patterns.js`), found across
runs. **This run only** (`src/findings.js`) sits behind a toggle, because one run cannot
tell a habit from a bad day. It is opened by default only while there are fewer than three
runs.

### Habits across runs

Every stored run is recomputed from its raw events, so history saved by older versions
counts. Runs with fewer than half the expected notes are ignored.

| Rule | Value | Why |
|---|---|---|
| Window | last 10 usable runs, from the last 20 | Using all history would keep reporting habits the player has already fixed |
| Whole-run habit | in at least 3 runs and 60% of those measured | Repetition is what separates a habit from noise |
| Single-note habit | at least 5 runs, 70% of them, and a mean at least 4 standard errors from zero | Over a hundred positions are scanned, so something always looks consistent by luck |
| Ranking | share of runs × median size ÷ threshold, size capped at 4 | Puts different units on one footing. A heuristic, not calibrated |
| One per family | the strongest of, say, all sync faults | One underlying fault can't take all three places |

Thresholds are those in the single-run table below, plus five that aren't in it: a narrow
loudness range (under 30, a warning rather than a single-run finding), note accuracy (any slip, 1.5%), hands apart without a consistent leader (15 ms, the edge of
"On track"), loudness steps going the wrong way (a third of them), and one
note standing out from its neighbours (below). Runs with mismatched hands count towards note accuracy only, because their
other figures are unreliable (§6); the report says how many. Pedalled runs are left out of
the note-connection habits. Metronome runs are left out of the evenness, tempo, drift and
consistency habits (§8), and tips don't suggest turning on a metronome that was already on.

**Single notes.** For loudness, timing and hand sync, each note's residual is compared with
the median of the two notes on either side:

$$c_i = \mathrm{res}_i - \operatorname{median}(\mathrm{res}_{i-2}, \mathrm{res}_{i-1}, \mathrm{res}_{i+1}, \mathrm{res}_{i+2})$$

Thresholds on the mean of $c_i$ are 8 velocity units, 8% of a note, and 10 ms. Comparing
with neighbours, rather than with the whole run, is what stops a bulging crescendo from
reading as a row of heavy notes (§7.5). Only runs of the same scale and length are pooled.

The first two and last two notes are never judged, since they have neighbours on one side
only, nor is the top note for loudness, where the target shape turns. The standard error
uses the larger of that note's own spread and the typical spread across notes, because five
runs are too few to estimate one note's spread.

These gates were set by simulation. Across 1,500 synthetic histories per case with no note
habit (steady, average and very uneven players, and a bulging crescendo), a false note habit
appeared in under 1%. The first version, without the last two rules, gave up to 52%. A real
habit of 12 velocity units on one note was found in 75% of histories at five runs and 91% at
ten. Synthetic noise is not real playing, so this still needs checking on real histories.

### This run only

Each candidate finding carries a severity, and the three highest survive:

| Finding | Trigger | Severity |
|---|---|---|
| Hand sync lead | $\lvert\text{bias}\rvert > 5$ ms | $\lvert\text{bias}\rvert / 5$ |
| Crescendo dips | any reversal at step $i < k$ | count of those reversals |
| Diminuendo swells | any reversal at step $i \ge k$ | count of those reversals |
| Wrong tempo | $\lvert\text{offset}\rvert > 0.05$ | $\lvert\text{offset}\rvert \times 10$ |
| Tempo drift | $\lvert\text{drift}\rvert > 0.1$ | $\lvert\text{drift}\rvert \times 5$ |
| Uneven notes | $\text{jitter} > 0.08$ | $\text{jitter} \times 8$ |
| One hand losing tempo | $\lvert\text{driftDifference}\rvert > 0.1$ | $\lvert\text{driftDifference}\rvert \times 5$ |
| Hand imbalance | $\lvert\text{balance}\rvert > 10$ | $\lvert\text{balance}\rvert / 10$ |
| Detached | $\text{articulation} > 0.3$ | $\text{articulation} \times 3$ |
| Overlapping | $\text{articulation} < -0.2$ | $\lvert\text{articulation}\rvert \times 3$ |
| Uneven joins | $\text{articulation\_var} > 0.15$ and above $\lvert\text{articulation}\rvert$ | $\text{articulation\_var} \times 3$ |

Severities put different units on a roughly common footing, but not an equal one: at its own
trigger, sync or balance scores 1 while tempo or drift scores 0.5, and dips and swells count one
each. Loudness faults therefore tend to come first. The habit ranking above does divide every
fault by its own threshold. Both are heuristics, not calibrated.

Pedal, hand-mismatch and narrow-range warnings are surfaced **separately and above** the
findings. They must always show, so they are not ranked against crescendo dips.

Example output:

> - Your left hand is losing tempo relative to your right over the run.
> - Your left hand is consistently 8 ms ahead of your right.
> - Your crescendo dipped at notes 4 and 9.

---

## 10. Data model

One run, as stored in `localStorage` under the key `scale-practice-history` (an array of
these objects):

```json
{
  "runId": "uuid",
  "timestamp": 1730000000000,
  "sequence": { "N": 29, "k": 14 },
  "config": {
    "root": "C", "mode": "major", "octaves": 2,
    "bpm": 80, "notesPerBeat": 2,
    "handInterval": 12, "metronome": false
  },
  "events": [
    { "pitch": 60, "velocity": 48, "onset": 1000.2, "offset": 1180.5, "hand": "R" }
  ],
  "pedalDetected": false,
  "handMismatch": false,
  "metrics": {
    "timing": { "offset": 0.03, "drift": -0.08, "jitter": 0.057 },
    "timingPerHand": {
      "L": { "offset": 0.04, "drift": 0.06, "jitter": 0.081 },
      "R": { "offset": 0.02, "drift": -0.09, "jitter": 0.074 },
      "driftDifference": 0.15
    },
    "correctness": { "M": 58, "S": 0, "I": 1, "D": 0, "accuracy": 0.983 },
    "dynamics": {
      "R": { "score": 0.91, "range": 58, "reversals": [4, 9], "lumpiness": 0.22 },
      "L": { "score": 0.87, "range": 44, "reversals": [9],    "lumpiness": 0.31 }
    },
    "sync": { "bias": -8.4, "error": 11.2 },
    "legato": {
      "R": 0.04, "L": 0.09,
      "absR": 0.07, "absL": 0.12,
      "varR": 0.06, "varL": 0.11
    },
    "balance": -6.2
  }
}
```

Notes on the shape:

- `events` retains every raw note, so any metric can be recomputed later from stored
  runs without asking the player to play again. This matters for v3 calibration.
- `sequence` carries the expected note count and peak index. Both are derivable from
  `config`, but storing them lets a consumer interpret `reversals` without re-deriving
  the scale.
- **`reversals` holds step indices, not note indices** (§7.3). A value of 4 means the
  step from note 4 to note 5 went the wrong way, so the note out of line is note 5
  0-based — note 6 as a player would count it. The findings layer does that conversion;
  anything else reading this field must do it too.
- Intermediate arrays used only to draw the current report (per-note residuals, the
  ideal velocity curve, the paired stream) are **stripped before persisting** —
  they are all recomputable and would otherwise multiply the stored size of every run.
- Metrics that were skipped are `null`, never absent or zero, so a consumer can
  distinguish "not measured" from "measured as zero".

**Export**: a button writes the whole history array as pretty-printed JSON to a
downloaded file, `scale-practice-history-<timestamp>.json`.

---

## 11. Code map

```
index.html          Screens: unsupported / onboarding / config / run / report
README.md           Quick start
DOCUMENTATION.md    This file
QA.md               Log of design questions and answers
CONTRIBUTING.md     Ground rules, and how to add a scale
src/
  main.js           Entry point, screen routing, event wiring, run lifecycle
  midi.js           Web MIDI access, Recorder class, note pairing, CC64 watch
  scale.js          Scale tables, sequence generation (+ dormant fingering data)
  metrics.js        Hand separation, pairing, and every §7 metric
  stats.js          mean, population stdev, least-squares fit, correlation
  run.js            Orchestrates one run: raw events + config → full metrics object
  findings.js       Metrics → ranked plain-English findings
  metric-info.js    Value, display fraction and plain-English text per headline metric
  patterns.js       Stored runs → habits that repeat across them
  ui.js             Report rendering: numbers, per-note strip, findings, habits
  charts.js         Spider chart, velocity chart and progress charts (SVG)
  guide.js          The "How do I read this?" walkthrough
  tooltip.js        Shared tooltip
  metronome.js      Web Audio click, scheduled on the audio clock
  piano.js          Optional piano sound, from samples/piano/
  storage.js        localStorage history, JSON export, uuid
  style.css         Styling — large type, high contrast, generous targets
samples/            Piano recordings, their licence and credit (§7.9)
tools/              make-samples.py, which rebuilds the recordings
test/               Test suite, and demo.html with its simulated piano (§16)
screenshots/        The app, captured from the demo
```

| Module | Depends on | Notes |
|---|---|---|
| `stats.js` | — | Pure; no DOM, no browser APIs |
| `scale.js` | — | Pure; the only place scale knowledge lives |
| `metrics.js` | `stats` | Pure; every function is independently testable |
| `run.js` | `scale`, `metrics`, `storage` | Pure apart from `uuid`/`Date.now` |
| `findings.js` | — | Pure; takes a run, returns strings |
| `patterns.js` | `run`, `metrics`, `stats` | Pure; takes stored runs, returns habits |
| `midi.js` | — | The only module touching Web MIDI |
| `metric-info.js` | `metrics` | Pure; takes a run, returns text and numbers |
| `ui.js`, `charts.js`, `guide.js`, `tooltip.js` | `metric-info`, `run`, `metrics`, `stats` | The only modules touching the DOM besides `main` |
| `metronome.js` | — | Web Audio; the beat timing itself is a pure function |
| `piano.js` | — | Web Audio; choice of sample and loudness are pure functions |
| `main.js` | everything | Wiring only |

The metric layer is deliberately free of both DOM and MIDI dependencies, which is what
made it testable by feeding synthetic events straight into `analyzeRun`.

---

## 12. Degenerate cases and guards

| Situation | Behaviour |
|---|---|
| Browser without Web MIDI | Unsupported screen naming Chrome; nothing else loads |
| MIDI permission denied | Plain-language error, retry available |
| No devices connected | Device picker says so; Start stays disabled |
| Device connected/removed mid-session | `onstatechange` repopulates the picker |
| Tempo not set, or outside 20–240 BPM | Start button disabled, with the reason shown — $T$ is required by three subsystems |
| Stop pressed with zero notes | Returns to config; no empty run is stored |
| Fewer than 2 notes in a hand | Dynamics and legato for that hand → `null` |
| Hand streams differ in length | Run flagged; timing and sync → `null`; correctness, dynamics, legato and balance still computed per hand |
| Played note count ≠ expected $N$ | Peak index clamped to $\min(k,\ \text{len}-1)$; metrics computed over the actual length, so a short run degrades rather than crashes |
| All velocities identical | Dynamics score, range and lumpiness are all 0; every step counts as a reversal; the range warning shows |
| Half of the scale has fewer than 3 notes | That half is left out of the dynamics score; if both are, the score is `null` |
| Piano sound can't load | The switch turns itself off with a message; recording still works |
| Note-off with no matching note-on | Ignored |
| Pedal used | Run flagged prominently, metrics still reported |
| `localStorage` unavailable or corrupt | History reads return `[]` rather than throwing |

The general principle: **degrade and disclose, never silently fabricate**. Every skipped
metric is `null` and every unreliable run carries a visible flag.

---

## 13. Implementation status

### Built and verified

| Area | Status |
|---|---|
| Web MIDI connection, device picker, live raw event log | ✅ |
| Note-on-velocity-0 handling, CC 64 pedal detection | ✅ |
| Unsupported-browser detection | ✅ |
| Three-step onboarding, config screen, start/stop run control | ✅ |
| C major sequence generation, 1–4 octaves | ✅ |
| Hand separation by onset clustering | ✅ |
| Timing decomposition (offset, drift, jitter) on the paired timeline | ✅ |
| Per-hand timing + drift difference, with drill-down panel and finding | ✅ |
| Note correctness — greedy aligner with lookahead | ✅ |
| Dynamics — score, range, reversals, lumpiness, per hand | ✅ |
| Hand synchronisation — bias and error | ✅ |
| Per-note velocity and timing residuals (strip + habit detector) | ✅ |
| Legato — signed mean, unsigned mean and variance, per hand, all three surfaced | ✅ |
| Hand balance | ✅ |
| Spider chart and numbers list | ✅ |
| Guided walkthrough and tooltips | ✅ |
| Metronome | ✅ |
| Piano sound | ✅ |
| Per-note strip with hover detail | ✅ |
| Velocity chart with ideal triangle overlay | ✅ |
| Ranked plain-English findings | ✅ |
| Habits across runs, including single notes | ✅ |
| `localStorage` history, progress charts, JSON export | ✅ |

### Known gaps in what is built

| Gap | Detail |
|---|---|
| One missed note disrupts the report | See the known limitation in [§6](#6-hand-separation). Disclosed to the player, not corrected. |
| Strip does not wrap | Beyond ~4 octaves the strip scrolls horizontally rather than wrapping to a second line. |
| No per-note legato visual | Articulation is reported as three numbers per hand, not as a strip row. A deliberate call — the strip already carries four rows and two more earned their space less than they cost in clutter. The per-note gaps are computed, so adding a row later is a few lines. |
| Not tested on hardware | See [§16](#16-testing). |

### Deliberately not built

These are left for v3 by design, not oversights:

- Scales other than C major. The data model supports them, but there is no way to choose one yet.
- Needleman–Wunsch alignment.
- Calibrated composite score.

---

## 14. Roadmap

### v3.1 — Calibrated composite score

The blocker is not code, it is data. Raw metrics live in different units and cannot be
averaged; conversion to a common 0–100 scale requires anchor points, and nothing in the
mathematics supplies them. They are a judgement about what counts as good playing.

Procedure:

1. Gather runs at known quality levels — careful, typical, deliberately sloppy — from
   real players on real instruments.
2. Observe the actual distribution of each raw metric.
3. Place three anchors so that careful ≈ 90, typical ≈ 70, sloppy ≈ 40.
4. Map raw → 0–100 by piecewise-linear interpolation through the anchors.

$$\text{score}_\text{total} = \sum_m w_m \cdot \text{score}_m, \qquad \sum_m w_m = 1$$

Suggested default weights, reflecting that dynamics is the point of this exercise:

| Metric | Weight |
|---|---|
| Dynamics (score + reversals + lumpiness) | 0.40 |
| Timing (jitter + drift + offset) | 0.25 |
| Hand sync | 0.15 |
| Note correctness | 0.10 |
| Legato | 0.05 |
| Hand balance | 0.05 |

Weights user-editable in an advanced panel.

**Sub-scores must always remain visible.** A single number tells the player they scored
62 and nothing about what to do tomorrow morning.

Because every run stores its complete raw event list, calibration can be performed
retroactively against history already collected — no one has to replay anything.

### v3.2 — Needleman–Wunsch alignment

Replace the greedy matcher with full dynamic programming. Costs: match 0, substitution 1,
gap 1. Fill the DP grid, trace back the minimum-cost path.

The greedy matcher with one-step lookahead handles isolated errors correctly, which
covers the overwhelming majority of real runs. It is weaker on dense or adjacent errors,
where a locally plausible choice can cascade. NW is optimal by construction and removes
that whole class of misreport.

### v3.3 — More scales

The data structures are already general. Adding a scale requires:

1. An interval array in `SCALES` (or a root pitch in `ROOT_PITCH`).
2. A `{ cycle, first, last }` fingering entry per hand in `FINGERINGS` (see §3).

Sequence folding, fingering expansion, crossing derivation and every metric are derived from
that. What is still missing is a way to choose a scale: `currentConfig` in `src/main.js`
always sends C major, and the set-up screen says so.

**One known limit of the fingering model.** It assumes the descent reuses the ascending
fingering reversed, which holds for C major and most standard scales. Scales where the
conventional descending fingering differs from the reversed ascending one would need a
separate descending cycle — a field addition, not a redesign, but it will need handling
before those scales ship. Likewise, the model assumes one fixed cycle per hand per
scale; it does not express fingerings that change between the first and later octaves
beyond the `first`/`last` overrides.

### Done in v2 — The consistency detector

> **Built, as described in [§9](#9-findings-engine).** The original design is kept below for its
> reasoning. One change: notes are compared with their neighbours, not with the whole run.

**The replacement for the removed thumb-crossing metric (§7.5), and the single most
important planned feature.**

The principle: a fault worth reporting is one that *repeats*. Hand-sync bias, hand
balance and a heavy finger are all **habits**, and a single run cannot distinguish a
habit from a bad day. Aggregating across runs can.

Designed to be **metric-agnostic from the start** — it takes any per-note quantity, not
just dynamics. The same machinery should serve velocity residuals, timing residuals,
articulation gaps and hand-sync error, because "which position is consistently off?" is
the same question in every case.

#### Shape of it

For note position $i$ across the player's last $R$ runs, take the per-run residuals
$\mathrm{res}_i^{(1)} \dots \mathrm{res}_i^{(R)}$ and flag positions that clear **two**
gates:

| Gate | Why |
|---|---|
| **Magnitude** — mean residual exceeds a practical threshold | A perfectly repeatable 1-unit deviation is not worth a player's attention |
| **Repetition** — it recurs in most runs, e.g. 11 of 14 | This is what handles multiple comparisons. Scanning 29 positions, some will look extreme in any single run by chance; noise does not repeat 11 times out of 14 |

Report it in those terms rather than as a statistic — *"note 11 (F5) comes out 9 velocity
units loud in 11 of your last 14 runs"* is both more honest and more usable than a
p-value.

#### Two constraints carried over from §7.5

1. **Compare each position against the rest of its own run, not against zero.** A
   player whose whole crescendo bulges has every note high; without the contrast the
   detector flags everything and duplicates what the dynamics score already measures. This applies
   to every metric it is extended to.
2. **Fingering may annotate a finding, never gate it.** If flagged positions coincide
   with standard crossing points, the dormant tables in `src/scale.js` can append a
   hedged explanation. That ordering — detect first, explain second — is the whole point
   of the §7.5 removal and must not be inverted.

#### No storage change needed

Every run already persists its complete raw `events`, and residuals are fully
recomputable from those plus `config` (§10). The detector can therefore run
**retroactively over every run already in a player's history** — nothing has to be
replayed, and the feature works the first time it ships for anyone with existing runs.

### Smaller items

- Wrap the strip beyond 4 octaves.
- Clear-history control in the UI (`clearHistory` exists but is unused).

---

## 15. Open questions

### Resolved

**1. Hand interval and the pitch split.** Resolved by abandoning the fixed pitch
threshold, for the arithmetic reason in [§6](#6-hand-separation): at the default two
octaves with a 12-semitone interval, the hands' ranges overlap by a full octave and 21
of 29 left-hand notes would be misclassified. Onset clustering replaces it and is
independent of the interval. The interval remains configurable; it no longer affects
hand separation except in the singleton fallback.

**2. `notesPerBeat`.** Exposed as an explicit setting (1, 2 or 4 notes per beat,
defaulting to eighths) rather than fixed. The player sets BPM on their metronome in
familiar units and tells the app how many notes go in a beat, which avoids asking anyone
to compute notes-per-minute.

**3. Run boundaries.** Explicit Start and Stop buttons, as anticipated — simpler and less
error-prone for the target users than auto-detecting from the first and last expected
note, and a fumbled start is recoverable rather than silently corrupting.

### Still open

**4. Is the clustering window right?** $w = \operatorname{clamp}(T/2, 40, 200)$ ms is
reasoned, not measured. A player whose hands are habitually far apart is exactly the
player this app is for, and also the one most likely to defeat the clustering. Needs
real runs from a struggling player.

**5. Are the colour thresholds meaningful?** The strip's green/amber/red cuts (5%/15% of
a note, 8/20 velocity units, 10/25 ms) are informed guesses. They should be re-derived
from the same empirical distributions that will anchor the composite score.

**6. Is velocity a good enough loudness proxy in practice?** The reasoning in
[§7.3](#73-dynamics) is sound but untested against a real instrument's velocity curve.

**7. Does the report change behaviour?** The entire premise is that per-note location
information changes what a player does at the piano tomorrow. That is an empirical claim
about people, and it has not been tested on anyone.

---

## 16. Testing

### Persisted test suite

`test/` holds a real, re-runnable test suite — no framework, no build step, no test
runner installed, so it runs the same way the app does: open `test/index.html` in a browser.
`test/assert.js` is a ~30-line harness (`test`, `assert`, `assertEqual`, `assertClose`);
`test/tests.js` holds the cases. 62 cases as of 2026-12-31, all passing — the runner
prints the live count, which is the number to trust:

| Area | What's covered |
|---|---|
| Sequence generation | Note count and peak index formulas, the top note struck once not twice, descending mirrors ascending, LH = RH − interval |
| Fingering / crossings (dormant data) | Full 2-octave fingering for both hands (thumb on the octave join, 5 only on the terminal note), derived crossing indices for 1 and 2 octaves, and that LH and RH cross at different indices. Protects the tables for their future use as an annotation layer; no metric depends on them. |
| Pure math | `linreg` recovers a known slope/intercept exactly; `idealRamp` peaks at exactly 1 |
| Note alignment | Exact match, one insertion, one deletion, one substitution — each classified correctly, not cascaded |
| Full pipeline (`analyzeRun`) | A clean run scores clean across every metric; hand-pitch-overlap doesn't break separation (see below); one wrong note doesn't tank overall accuracy; a hand-count mismatch flags the run and nulls timing/sync while still computing dynamics; the pedal flag propagates; an all-flat-velocity run degrades to documented values (§12) instead of `NaN` or a crash |
| Dynamics score and range | Flat, backwards and narrow playing score at or near their §7.3 values; a run stopped early is judged on the way up only; the range warning shows below 30 whatever else is wrong |
| Labels | Note accuracy uses its stricter cut-offs |
| Per-hand timing | Both hands measured on a clean run; a synthetic run where only the left hand decelerates is correctly attributed to that hand via `driftDifference`; per-hand timing survives a hand-count mismatch; stored `metrics.timing` carries scalars only, with the residual arrays confined to `_detail` per the §10 schema |
| Legato | A run alternating $0.2\,T$ overlap and $0.2\,T$ gap: asserts the signed mean cancels to ≈0 while `articulation_abs`, `articulation_var` and the uneven-articulation finding all catch it |
| Report rendering | Every renderer called against a real run object and checked for emitting output — a smoke test for DOM typos, which the pure-function tests cannot catch — plus the per-hand panel's empty state and the drift-difference finding wording; unmeasured metrics are blank, never zero; every walkthrough step points at something real |
| Tooltips | One idea per line, on every kind except the velocity chart's |
| Habits and progress | What must *not* be reported: one-off slips, fixed habits, bulging crescendos, too few runs, damaged runs. Also that one good run isn't "Improving" |
| Metronome | Beats land on the tempo and rejoin it after a stall; its runs are left out of the right habits and charts only; tips and labels say when it was on |
| Piano sound | Sample choice, keys, pedal and switching off; and, on rendered audio, that harder is louder, notes start within 4 ms and big chords don't distort |
| Recording and hosting | Keys held at Stop are kept; asset paths are relative |

Because the metric modules (`stats.js`, `scale.js`, `metrics.js`, `run.js`) have no DOM
or MIDI dependency, this same suite would port to a real runner (Vitest, Jest, Node's
built-in `node:test`) with no changes to the test bodies, only to how they're invoked —
worth doing once Node is available in the dev environment.

One case is a deliberate **regression guard**, not just a correctness check: "hand-pitch-
range overlap does not break separation." At this project's default config the left
hand climbs to MIDI 72 while the right hand starts at 60 — their ranges overlap by a
full octave — and accuracy comes back at 100%. If someone simplifies
`splitHandsByOnset` back to the literal §3 fixed-threshold algorithm, this test drops to
~0.72 and fails loudly, specifically to catch that regression before it ships silently.

### Simulated piano

`test/demo.html` runs the real app with a simulated piano plugged in, for trying the whole
flow without hardware. It is a separate page; the real app never shows any of it. A banner
says it is a demo, and the set-up screen asks who should play (typical, careful, beginner,
or one missed note) and whether to start with nine earlier runs, so habits have something
to work from. The player starts by itself after Start run. Only the browser's MIDI entry
point and `localStorage` are replaced, so demo runs never reach the real history.
`screenshots/` was captured from it.

### What has not been verified

- **No physical MIDI keyboard was available.** Nothing in this project has been tested
  against real hardware. The MIDI layer's handling of real-world message quirks —
  running status, device-specific note-off conventions, timestamp precision — is
  implemented per spec but unconfirmed in practice.
- **Nobody has listened to the piano sound** on a real keyboard, or measured its delay.
- **No real playing.** Every test case above uses synthetic events with known
  properties. Synthetic data cannot stress the clustering window against a real player's
  hand spread, and cannot tell us whether the thresholds are calibrated sensibly.
- **No cross-browser testing.** Verified in Chrome only.

A hands-on-keyboard session is the highest-value next step, ahead of any new feature.

---

## 17. Running and deploying

### Locally

Web MIDI requires a secure context, but `localhost` is exempt from the HTTPS requirement,
so any static file server works:

```bash
ruby -run -e httpd . -p 8000     # Ruby ships with macOS
npx serve .                      # if Node is installed
python3 -m http.server 8000      # if Python is installed
```

Then open `http://localhost:8000` in Chrome.

**If the page is blank below the header after an update**, Chrome is mixing old saved files
with new ones. Reload with Cmd+Shift+R (Ctrl+Shift+R on Windows); a normal reload may not be enough.

### Deploying

Push the directory to a GitHub repo and enable GitHub Pages, or drag the folder into
Netlify. There is no build step, no dependency install and no configuration — the files
serve exactly as they are.

The only hard requirement is HTTPS, which both hosts provide by default and which Web
MIDI will refuse to work without.
