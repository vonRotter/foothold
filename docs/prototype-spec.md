# Foothold prototype: rules as built

This records every rule the game implements, including the ones the [project description](foothold-project.md) left undefined. Where the prototype departs from the description, it says so and why. All numbers live in `src/sim/data.ts`.

**Scope:** one hand-built 48×48 map, four colonists, six missions with different goals, five species and the Walking Hill (each met on its own before it is mixed with others), the adaptation rule, dissection reports, scars, taken colonists, one thing to learn after each mission, a build phase before each mission, building drops, growth between missions, and an ending. The first build of the prototype (§14.6) had three missions and two species.

**Not built:** the other six colonists and five roles, three species (Stalkers, Carriers, whose job the Skimmers do here, and Listeners), the signal mast, the armoury, the shelter, the water plant, and stores consumption. The description has ten attacks; this has six.

---

## 1. Problems in the description and how the prototype resolves them

### 1.1 The adaptation rule could not be computed as written

"What killed the most" across four categories compares counts that don't share a unit. Weapon and body part each have 4 values, position has 4, and time has 2. Kills spread over fewer values, so raw counts or raw shares favour time for that reason alone.

**Resolution.** For each value, the mind measures *concentration*:

```
share         = kills with this value / all kills in the attack
concentration = (share − 1/n) / (1 − 1/n)        n = number of values in the category
```

Concentration runs from 0 (an even spread or less) to 1 (every kill), whatever the category's size. The mind pushes the adaptation for the most concentrated value.

- Shares are taken over **all** kills, not just the kills that had a value in that category. Grenade and flamer kills hit no particular body part. Without this, one aimed kill in an attack of area kills would make the body-part category look 100% concentrated. A unit test found this bug.
- **Ties** go to the category adapted least recently, then to the fixed order weapon › part › position › time.
- **It never pushes the same change twice.** If the top value's adaptation already exists, the mind takes the next candidate.

The rule is fixed and learnable, and false lessons work. Three deliberate flamer kills outweigh one rifle kill to the legs, so the world adapts to fire (`tests/mind.test.ts`). The probe found the same effect in ordinary play: a bot that sometimes knifes creatures dilutes its weapon category, so the world adapts to body shots instead of bullets (§5).

### 1.2 The "time" category had no counter

| Kills came… | Adaptation | Effect |
|---|---|---|
| Early (turns 1–3) | Staggered arrival | Each wave after the first arrives one turn later per wave (the second +1, the third +2, …), so an overwatch trap catches fewer |
| Late (turn 4+) | Surge | Each wave after the first arrives one turn sooner, with +2 move on turns 1–2 |

These are the only things that ever change the wave schedule, and the shifted schedule is shown in the briefing before the mission (§3.2).

### 1.3 "Come from underground" overlapped with Rootcrawlers

**Resolution:** adaptations change bodies and timing only, and routes belong to species. The high-ground adaptation is *Climbers*: elevation gives no aim bonus and no cover reduction against them, and they go for colonists standing on raised ground within 10 tiles.

### 1.4 Scars

As written. Six scar types make a repeat scar unlikely: two random scars match 1 time in 6, so the "third downing kills" rule decides most outcomes. The third downing kills at the moment it happens, not after the battle, so the player sees it.

### 1.5 Beacon

The beacon must be dropped in the build phase before mission 6. It costs no stores, so a poor colony is never stuck, and where to put it is the last building decision of the campaign. Until it is down, Next mission refuses and says why. It is what the last mission is about: if it falls, the ship turns away.

### 1.6 Intent selection

Implemented in this order:

1. Mission 1: the habitat. Mission 4: the colonists. Mission 5: the world stays with its nest. Mission 6: the beacon.
2. Half the colonists or fewer left: the colonists.
3. A building dropped since the last attack: that building.
4. Otherwise, the building with the fewest walls within 2 tiles (ties: lowest HP).
5. Nothing standing: the colonists.

**Not implemented:** "the building that most improved the colony's last result". The description doesn't define how to measure improvement. That needs a definition before it can be built.

### 1.7 What losing an attack costs

The description says losing means "what did they reach". The prototype makes that concrete. A reached building is destroyed and stays destroyed, so its function is gone. If the habitat falls, half the remaining stores go with it. (Mission 1 is the exception: see §2, "The first mission is gentler".) A "colonists" intent is reached when half of those who started the attack are down, dead, or taken. A lost mission does not end the campaign: it goes on with whatever is left, unless no colonist is left (§3.5).

---

## 2. Combat

- **Turns:** two actions per colonist. Moving within mobility costs 1 action, and dashing to double mobility costs 2. Shooting, throwing, and overwatch end the colonist's turn (a marksman can learn to shoot and still move). Stabilising a downed ally costs 1 action.
- **Sight:** colonists see 18 tiles (14 with a lost eye), as far as the long rifle reaches. It was 15 in the first build, which silently cut the long rifle's range.
- **Hit chance (§14.1, decided):** visible percentages with honest rolls. The target panel lists every modifier. The log prints the chance and the roll, and a hit means roll < chance (0–99).

```
chance = aim + range + body part + cover + height + adaptations (+ overwatch)
```

| Modifier | Value |
|---|---|
| Half cover / full cover | −20 / −40 |
| Shooter higher than target | +10, and the target loses one level of cover |
| Torso / legs / sense organ / head | 0 / −5 / −20 / −30 |
| Overwatch | −15 (−25 with a lost eye, −45 with a tremor) |

- **A low wall in battle:** every colonist can put one up on a free, dry, clear tile right next to them, at most one level higher or lower, for 1 store and the rest of their turn. It is as loud as running (2). It is half cover, something to hold on to against a drag, and ends a Thornback's run. It is an ordinary low wall: it stays after the mission.
- **A shout:** 1 action, once a turn for each colonist, louder than a shot (4). What digs hears it within 14 tiles like any noise. What it does to a Thornback is under *The run-up*. The button is only there in a mission with something that listens.
- **Who is bitten next:** before the player ends the turn, whoever will be bitten by several creatures at once, or hard enough to go down, has a red sign over their head ("3 bites · up to −6"), and the line above the ability bar says the same with their health next to it. One bite that does not put anyone down gets no sign, so the signs stay worth reading. Pointing at a tile says what would happen there, single bites too. The forecast (`comingBites`) uses the creatures' own choice of target and their own walk, and changes nothing; tests compare it with what then happens. It names the most that can happen: bites can miss, and whoever moves or is shot changes it.
- **Carrying:** two actions, for someone next to a colonist who is down, or next to the beacon in mission 6. They walk as far as one action goes, in one go, and set the load down. The button is only there when there is something to carry.
- **Body parts:** torso +1 damage; legs −1 damage and slows (−3 move); sense organ −1 damage and blinds for 2 enemy turns (the creature wanders and only strikes what is adjacent); head kills outright.
- **Leaning out:** a blocker of sight (wall, rock, building, thorn) diagonal to the shooter or the target is seen past. Someone standing right behind one (the blocker straight in front, on the line of fire) leans out to either side tile that is open and level, and sees from there. They stay on their tile, so they keep the blocker's cover, and the rule works the same for creatures, so whoever leans out can be shot back. One tile back from a wall there is no lean.
- **Cover:** taken from the neighbouring tile on the attacker's side. Rock, buildings, walls, and higher ground give full cover. Low walls, trees, thorn, and rubble give half. A wall with 2 or more growth contacts loses one level.
- **Area weapons** (grenade, flamer) land on the chosen tile with no roll, hit everyone in a 3×3 area including colonists, and record no body part. Grenades destroy low walls and growth. Flamers burn growth and trees, and burned ground never grows back.
- **Downed:** at 0 HP, a colonist bleeds out in 3 enemy turns (4 with an infirmary) unless an adjacent ally stabilises them. Survivors get a random scar after the battle.
- **The first mission is gentler (owner's decision, for the 8 to 12 audience).** In mission 1 no loss is permanent: a colonist who would bleed out is carried back to the habitat with 1 HP and a scar, a mission-1 "fall" (everyone down) kills no one, and a destroyed habitat costs no stores and is rebuilt after the mission at half its HP. The briefing says so, the log says so when it happens, and the aftermath says that from mission 2 on these losses are permanent. Mission 2's briefing warns that losses are now permanent.

### Colonists

| Role | HP | Aim | Weapons |
|---|---|---|---|
| Rifleman | 7 | 70 | Rifle, grenade (1), knife |
| Marksman | 5 | 76 | Long rifle (heavy), pistol, knife |
| Engineer | 6 | 58 | Pistol, flamer (2, heavy), knife |
| Xenobiologist | 4 | 48 | Pistol, knife |
| Breacher | 8 | 72 | Shotgun, knife |
| Pathfinder | 6 | 66 | Carbine, knife |
| Medic | 5 | 52 | Pistol, knife |
| Signaller | 5 | 56 | Pistol, knife |

**Who lands.** The first campaign in the valley is played with the first four, and teaches the game. When the player chooses where to land, they also choose who: four of the eight. The screen says what a crew goes without (no engineer: no full walls; no xenobiologist: no reports; no flamer or grenades), remembers the last crew, and shows how often each of them has come home. Dares that the crew cannot do are not offered.

What only the other four can do (numbers in `src/sim/data.ts`):

- **Breacher:** a shotgun hit within 3 tiles throws the creature 2 tiles straight back. Against a wall, a rock, a building, or higher ground it takes 1 more damage; over a drop of two levels, 2 more. Thornbacks and the Hill are too heavy. On Overwatch the shotgun waits until something is that close, and a hit ends its walk. Where it would land is shown before the shot.
- **Pathfinder:** not heard walking or running, and not slowed by thorn. Three snares a mission, one action each, silent, on a tile beside them. The first creature on foot to step on one stops there and cannot walk in its next turn; it still bites. A running Thornback falls and is stunned. Skimmers, diggers, and the Hill are not caught.
- **Medic:** three dressings a mission, one action, +3 HP for themselves or someone beside them. Staffing the infirmary between missions heals one scar: the newest of whoever has the most.
- **Signaller:** an order gives someone within 10 tiles one more action, even after a shot. It ends the Signaller's turn, is as loud as a shot, and can be given once a turn. With a Signaller along, the way in of a later wave is known 3 turns ahead instead of 1.

### Species (fixed tactical rules)

Each species has one rule a player can learn and one habit it punishes. The rule and what works against it are on the briefing card when it first comes, and on the hover card in every battle.

| Species | HP | Move | Behaviour | Punishes | Answers |
|---|---|---|---|---|---|
| Grazer | 4 | 7 | Runs for the intent. Gnaws a building (1) if adjacent, otherwise bites an adjacent colonist (75%, 2), otherwise flicks quills at a colonist within 4 (60% − cover, 1). | Standing in the open | Cover, shooting it on the way in |
| Rootcrawler | 7 | 4 (5 underground) | **Hears.** Underground it is blind and cannot be shot. It digs in a straight line, under anything but rock, towards the loudest colonist within 14 tiles: a shot (3) is louder than a run (2), a run than a walk (1), and the nearest of two just as loud. Standing still and Overwatch are silent. If it hears no one, it digs for the intent. It surfaces next to a colonist, near its target, or when its air runs out (6 turns), which triggers Overwatch: in that moment its soft underside shows, and a body shot does double damage. Then its **shell** closes: bullets and blades do 1 damage, grenades and fire do full damage, and Point out opens it. In its next turn it goes for whoever it followed (within 8 tiles), gnaws (3) or slams (75%, 2), and digs in again. | Trusting walls, shooting first | One colonist makes noise, the others wait on Overwatch around them |
| Thornback | 12 | 3 | Walks straight for the intent. A wall, low wall, or crate in its way is smashed, which uses the rest of its move. Its plates cover 60° to each side of the way it faces: from there a shot at the body, sense organ, or head does 1 damage, and the head does not kill. It gnaws for 4 and slams for 4 (70%). | Shooting the nearest thing in the body, and not looking at the red | Legs (slowed, and a run is broken), a wall in its lane, its side or back, grenades and fire, Point out |
| Skimmer | 3 | 10 | Flies over everything. Goes for the nearest colonist who has no one on a neighbouring tile and snatches them (90%), then flies 8 tiles a turn to the nearest map edge. If no one is alone, it drags the nearest colonist two tiles its way, unless something solid is on that side; then it claws (50%, 1). Nothing gives it cover, and nothing hides it. | Standing alone, or in a huddle in the open | Pairs with a wall, a crate, or a friend on the side they come from, Overwatch (no penalty), raised ground (+15) |
| Sporecaster | 5 | 4 | Backs away from anyone within 5 tiles, walks up until someone is within 10, and every other turn throws a 3×3 cloud at the colonist with the most others around them. It needs no line of sight. | Bunching up, and waiting | Spreading out, stepping out, going to get it |
| Walking Hill | 46 | 2 | See below. | Shooting it anywhere | Its legs, then its heart |

**The run-up.** As soon as a Thornback has a straight line (one of the eight directions) of at most 8 tiles to the building it came for, it stops and paws the ground. Its lane is shown in red for the whole player turn, and in orange already the turn before it lines up. On its next turn it runs the lane: whoever stands in it takes 4 and is thrown aside, out of the lane, and the building takes 8. Four things stop it. A hit in the legs, or blinding it, breaks the run, and that Thornback never tries again (also with plated legs). A wall, low wall, or crate in the lane stops it too: the wall is gone, and the Thornback lies stunned, loses its next turn, and has no plates until then. It does not avoid walls, so a wall in its lane is a trap, and the lane shown ends there. Overwatch can kill it on the way. And a shout from within 8 tiles turns it: it now runs at whoever shouted and on past them, 8 tiles in all, over anyone in between. If a rock, a tree, a cliff, or a wall stands in that way, it lies stunned as it does after a wall. If a building does, that building takes the 8. Otherwise it has only lost time: it looks for a new line and tries again. The shouter can use a second action to step aside.

What is shown ahead (`comingRun`, `firstRuns`) is worked out by the same code that moves the creature, on the state as it stands, and changes nothing: tests compare it with what then happens. Whoever steps in the way, a slowed leg, or a new wall can still change it.

**The drag.** A Skimmer that finds no one alone goes for the nearest colonist and drags them two tiles towards itself. A wall, a low wall, a crate, a building, water, higher ground, or a friend on that side holds them. Whoever has been dragged out is left alone until they have had a turn: the player always gets to answer.

A shot at a Skimmer in the colonist's own turn has −20. Hitting its legs makes it set down whoever it carries, unhurt. Shot dead any other way, it drops them, and the fall does 2 damage (never the last health point). Either way they land on the nearest free tile and can act in their next turn. A colonist carried off the map is **taken**, not dead (§3.5).

**Spores.** A cloud hangs for two world turns. Whoever stands in it when the player ends the turn takes 1 damage for each colonist in that same cloud: 1 alone, 2 each for two, 3 each for three. Aiming from inside has −20. The first version did 2 damage to everyone, and the probe showed that it did not punish bunching at all (21 of 24 missions held by a bot that ignored the clouds, 19 by one that avoided them), so the damage now grows with company.

**The Walking Hill** stands on nine tiles and takes two steps a turn straight to the beacon, crushing what it steps on. Where it will step, and what the slam around its feet will reach, is drawn in red before the player's turn: whoever ends the turn there takes 3 damage. The beacon, or whatever else it came for, is pounded for 5 a turn; a building that only stands in its way for 6, so a building is a delay and not a wall. Shots at its body do 1 less damage (2 less once bodies are keeled), where every other creature takes 1 more, a hit to the sense organ stops the slam from reaching past its feet next turn, and damage to its legs adds up: at 9 (13 once legs are plated) it kneels. It then loses its next turn, and its heart (aimed at as the head) is open for ×3 damage. A grenade counts double against its legs. If it dies, the mission is won at once.

**The race.** The Hill does not have to be killed; it has to be late. The objective box shows a row of turns: orange while it walks, red while it strikes, a cross where the beacon falls, and a triangle where the ship lands, with "3 turns too soon. Win time!" or "The ship is there first". It is worked out (`hillRace`) with the Hill's own steps, for the case that nobody does anything more; tests compare it with what then happens. Grazers and Thornbacks who are at the beacon, or get there this turn, are counted with it, and the box says what they take each turn. Those still on their way, and run-ups, are not. Three things win time: bringing it to its knees (a turn each time), a building in its way, and **carrying the beacon**. Each time it is carried the beacon loses 3 of its 16 health, and the ship lands one turn later, because it has to find the light again. While choosing the place, the game says when the beacon falls now and when it would fall there. With 3 health or less it can no longer be carried.

**Going on board.** At the end of the last turn the ship comes down over the beacon and lets down a ladder. The mission is not over: everyone has to get next to the beacon and climb on board (1 action), and can take along someone next to them who is down. The world keeps coming. When the beacon falls the ship has to go: with at least one on board the campaign is won, and whoever is still outside is left behind; with no one on board it is lost.

### Adaptations

| Category → value | Adaptation | Effect |
|---|---|---|
| Weapon → ballistic | Layered chitin | Bullets −1 damage |
| Weapon → fire | Wet hide | Fire −1 damage, no burning |
| Weapon → explosive | Packed bodies | Explosives −2 damage |
| Weapon → blade | Barbed hide | Blades −1 damage; attacker takes 1 |
| Part → legs | Leg plates | Leg shots −15, no slow |
| Part → torso | Keeled chest | Body shots −1 damage |
| Part → head | Sunken head | Head shots −15 |
| Part → sense | Hooded senses | Sense shots −10, no blinding |
| Position → high ground | Climbers | No height advantage against them; hunt colonists on raised ground |
| Position → cover (mid-range, 4–9 tiles) | Hooked limbs | Their attacks treat full cover as half and ignore half |
| Position → close (≤ 3 tiles) | Lunge | +1 move, +1 damage up close |
| Position → long (≥ 10 tiles) | Mottled skin | Shots from 10+ tiles −20 |
| Time → early | Staggered arrival | See §1.2 |
| Time → late | Surge | See §1.2 |

Adaptations apply to every species, including species that first appear later. Where the general effect would mean nothing, it has a counterpart: leg plates raise what it takes to bring the Hill down from 9 to 13, and Lunge adds 1 to its slam. The rule itself is unchanged, and the kills of the new species count like any others.

### What colonists learn

After each mission survived, one colonist learns one of two things, in the order of the squad. Once everyone has learned something, the last choice is for the whole squad. There is no tree, no points, and no way to get both.

| Who | First | Second |
|---|---|---|
| Rifleman | Double watch: on Overwatch, shoots at two creatures | Full belt: three grenades instead of one |
| Marksman | Shoot and move: a shot costs one action and does not end the turn, still one shot a turn | Steady hands: +20 in a turn without moving first, and on Overwatch |
| Engineer | Big tank: the flamer works five times, and reaches 2 tiles further | Quick repair: twice a mission, mend 4 of a building's health in battle |
| Xenobiologist | On your feet: Stabilise puts someone back on their feet with 3 HP, once each per mission | Point out: until the turn ends, everyone has +20 against one creature, and its plates do not help it |
| Breacher | Both barrels: the shotgun costs one action, and can be fired twice a turn | Hard push: throws 4 tiles instead of 2, and breaks a Thornback's run |
| Pathfinder | Long line: six snares instead of three | Ambush: +2 damage to anything slowed, snared, stunned, or blind |
| Medic | Full bag: six dressings instead of three | Good arm: throws a dressing up to 6 tiles, also to someone who is down |
| Signaller | Quick call: an order costs one action and does not end the turn | Long ears: every later way in is known from the start of a mission |
| Everyone | Thick skin: 2 more HP | Know the ground: 1 tile further with each move |

### Help

The settings have a **Help** choice, off unless the player turns it on: +15 on every shot (shown in the target panel as its own line) and 2 more turns to save someone who is down. The creatures, the waves, and the goals stay the same, and nothing is held back for using it.

**How the player finds out (§14.5, kept open):** the rule is never stated in the interface. With the xeno lab staffed by the xenobiologist during the build phase, the player gets a dissection report in plain language, and the change is added to a "What you know they have become" list. Without it, the battle log describes each adaptation the first time it affects a shot or an attack.

---

## 3. The map, the missions, and the build phase

### 3.1 The valley

The first landing site. 48×48 tiles in two hand-authored layers (height 0–3 and features), in `src/sim/map.ts`.

- **Height:** a step of 1 is a slope that costs an extra move. A step of 2 or more is a cliff: it cannot be crossed, it gives full cover to someone standing at its foot, and ground higher than both shooter and target blocks sight. A north plateau is cut by a ravine; an east plateau has a crest and one ramp down to the plain; south of the river are hills.
- **River:** deep water blocks movement but not sight. It runs south down the west side and then east along the south, with two fords (shallow, +1 move, no cover). Rootcrawlers tunnel under it.
- **Approaches:** the ravine (north), the ridge pass (east), the forest across the river (west, via the west ford), and the southern ford.
- **The colony** may build and deploy within 10 tiles of the centre (a 21×21 area, shown as a dashed line). The starting base fills the middle: a 3×3 habitat on a concrete apron, three full walls, six low walls, and four cargo crates, which act as vaultable half cover. The rest of the area is room to grow.

### 3.1b The other landing sites

Same rules, same missions, same colony area and habitat; other ground (`src/sim/sites.ts`). Each has four ways in, three places a nest can grow, four cargo pods outside the colony (11 or 12 stores in all), and its own starting walls. The first time someone plays, *Land* goes to the valley, with the others one button away. After that the game asks where to land every time, and shows what has been done in each place.

| Site | The ground | What it asks for |
|---|---|---|
| **The valley** | Open ground between a ravine, a ridge, and a river | You see them coming |
| **The river island** | The river parts round the whole colony area. Four fords: north and south 6 tiles wide, east 4, west 3. Two knolls inside | Walkers have to wade; diggers and Skimmers do not. The way to the nest goes over a ford too |
| **The thicket** | A clearing in dense thorn, four worn paths in, two knolls inside, a pool | Thorn blocks sight and slows colonists, not creatures, and it starts close. Cut or burn it, or hold the knolls |

**The world remembers** is an option on that choice. Two adaptations of different categories, picked from the seed, are there from mission 1, and the player is told which. Nothing else changes.

Where the beacon goes matters most before mission 6. On the island, six seeds each: held 6 of 6 with the Hill starting 15 tiles away, and 0 of 6 with it 12.6 tiles away. The dialog that drops the beacon therefore says which way the Hill would come from that spot, and how many tiles away it would start.

### 3.1c Dares

From mission 2 on, the briefing offers two dares, chosen by the campaign's seed and the mission. Taking neither is always fine. One can be taken, and changed until deployment. A dare is kept only if the mission is held as well. Not keeping one costs nothing.

| Dare | Asks for | Missions | Pays |
|---|---|---|---|
| Between the eyes | 3 kills with shots to the head | 2, 4, 5 | 6 stores |
| Let them come | 3 kills on Overwatch | 2, 4 | 6 stores |
| Fire and thunder | 3 kills with grenades or the flamer | 2, 3, 5 | 6 stores |
| Everyone on their feet | No one goes down or is taken | 2, 4, 5 | 6 stores |
| Hardly a scratch | The target has 3/4 of its health at the end | 3 | 6 stores |
| More of them | Three more Grazers with the first wave | 2, 3, 4 | A lesson |
| All hands | Everyone kills at least one | 2, 4 | A lesson |
| None see the sun | Every Thornback dead before sunrise | 3 | A lesson |
| Feet on the ground | No Skimmer lifts anyone | 4 | A lesson |
| Silence the choir | Every Sporecaster dead, and the nest burned | 5 | A lesson |
| Burn it early | The nest is ash by the end of turn 3 | 5 | A lesson |
| Bring down the hill | The Walking Hill dies | 6 | Told in the ending |
| All aboard | No one goes down, and the ship leaves no one behind | 6 | Told in the ending |

A **lesson** comes after the usual choice of what to learn: two colonists who have learned something are named, and one of them learns the thing they passed by. Many dares ask for one way of fighting, and that is what the world adapts to (1.1): the price of a dare is often paid in the next mission.

### 3.2 Missions and waves

Each attack is one mission. Before it, a briefing shows the order, why, the creature met for the first time, and the **arrival schedule**:

| Mission | Hour and weather | Goal | New | Waves (turn: creatures, approach) |
|---|---|---|---|---|
| 1 First light | Morning | Defend the habitat | Grazer | 1: 5 Grazers (first) · 3: 3 Grazers (second) |
| 2 Under the walls | Rain | Defend what they come for | Rootcrawler | 1: 3 Rootcrawlers (first, 2 tiles closer in) · 2: 3 Grazers (second) · 4: 3 Rootcrawlers (second, closer in) |
| 3 Until sunrise | Night | Keep the building standing until the end of turn 8 | Thornback | 1: 2 Thornbacks (first) · 3: 2 Thornbacks (second) · 4: 3 Grazers (third) · 5: 1 Thornback (first) |
| 4 The takers | Dust | Do not let half of you be taken or down | Skimmer | 1: 5 Skimmers (far) · 3: 5 Skimmers, 1 Grazer (first) · 5: 5 Skimmers (second) |
| 5 The nest | Haze | Go out and burn the nest before the end of turn 10 | Sporecaster | 1: 3 Sporecasters · 2: 3 Grazers · 4: 1 Thornback (all from the nest) |
| 6 The walking hill | Storm | Keep the beacon standing until the ship lands at the end of turn 10, and get on board, or kill the Hill | Walking Hill | 1: the Hill (first) · 2: 3 Grazers (second) · 4: 2 Skimmers (far) · 5: 2 Thornbacks (second) · 7: 1 Sporecaster, 1 Rootcrawler (third) |

The weather is only for the eye and changes no rule.

**The nest** grows in one of three places outside the colony (the ravine, the ridge pass, or across the southern ford), fixed by the campaign's seed and shown from the build phase on. A colonist next to it can set it alight for one action, once a turn each. It takes two fires for each colonist who goes (eight for four), so it takes as many turns however many are left. Colonists taken in mission 4 are found alive in it. The flamer (2 fires) and a grenade (1) reach it from further off. **Turning back:** once the nest has burned at least once, or someone has gone down, and everyone who is left is inside the dashed line, the nest can be given up. (Before that the game says "Go and try": without this rule, giving up on turn 1 every time won the careful bot 29 campaigns of 50, nearly as many as playing the mission.) The mission is lost as if it had burst, but everyone there lives, and whoever is down gets up with a scar. The game asks first, with what it costs and what it saves. If it bursts, the mission is lost, and its spores hide the valley from the ship: mission 6 lasts two turns longer.

"First", "second", and "third" are the mind's shortest approaches to its target, and "far" is its last. Slow creatures come up part of the way in, so no one waits for them. Waves arrive on their turn whatever the player kills. **Where they come from** is shown on the map as a red column at the entry, with an arrow at the screen edge when it is out of view: the first wave's approach from the build phase on (computed live, so a dropped building or a wall across their shortest way can change it, and the feed says so when it does), every later wave's one turn before it arrives. (Showing every approach from the start would remove the reason for the signal mast in the full game; showing none made deployment guesswork.) During the mission the objective box shows the next wave's turn and size. A mission ends when its goal is met (for missions 1, 2, and 4, when every wave has arrived and every creature is dead; mission 3 also ends that way before sunrise), when the intent is reached, or when no colonist is standing. A 20-turn limit (they withdraw) exists only as a safety net.

### 3.3 The build phase

The game starts in a build phase, and one follows every mission. There are no days. Each colonist gets **one job** for the phase:

| Job | Effect |
|---|---|
| Build | Adds build points: 6 for the engineer, 3 for anyone else |
| Heal | At the end of the phase: full HP with an infirmary, +3 without |
| Rest | +2 HP |
| Staff the lab / workshop | Lab with the xenobiologist: the dissection report appears. Workshop with the engineer: full walls can be built |
| Retrain | Scarred colonists only: they become the chosen role at the end of the phase |

Everyone also gets +1 HP at the end of the phase.

**Build points belong to the builder who brings them.** Each placement is paid from the builders' points in the order of the jobs list (one builder's points are used up before the next one's), and remembers who paid. Taking a builder off Build takes back everything their points paid for this phase, newest first, plus anything placed later on the same tiles (a low wall raised to a full wall by someone else comes down with the low wall); the stores and the other builders' points go back. The jobs list shows each builder's points used ("2/3 points used"), each other job in a builder's menu says what it would take back ("Heal (+3) · takes back 2 low walls"), and the change is confirmed in the message line ("Ines stops building, so what Ines's build points paid for is taken back: 2 low walls. 2 stores go back."). A builder whose points are unspent changes job freely. Changing back to Build returns the points, not the walls. (Owner's report: building first and then changing jobs kept everything built, because the points were one pool that was larger than the stores could use. Taking work back was chosen over refusing the change because a refusal would leave a child hunting for which walls to undo.) Taking the engineer off the staffed workshop is still refused while full walls placed this phase stand. Undo puts a tile back exactly as it was, including a wall's overgrowth and rubble, so placing and undoing mends nothing for free. Saves from before points had owners are given payers on loading, in the order things were placed.

Placement, paid from build points and stores. Stores are the one resource: walls, repairs and buildings all use them, and each button shows its cost in stores.

| Action | Build points | Stores |
|---|---|---|
| Low wall | 1 | 1 |
| Full wall (needs the workshop staffed) | 2 | 2 |
| Clear thorn (up to 4 tiles beyond the colony) | 1 | 0 |
| Repair a building (+4 HP) | 1 | 1 |

Walls can be painted by dragging. Clicking a tile placed this phase undoes it, and Z undoes the last placement. Unspent build points are lost when the mission starts.

| Building | Cost (stores) | HP | Effect |
|---|---|---|---|
| Habitat module | (on landing) | 20 | Holds the stores |
| Xeno lab | 4 | 12 | Staffed by the xenobiologist: dissection report |
| Infirmary | 4 | 12 | Heal restores full HP; bleed-out takes one turn longer |
| Workshop | 4 | 12 | Staffed by the engineer: full walls can be built |

Starting stores: 6, enough for one building and two low walls, or six low walls, never for two buildings. Every building costs 4, so the choice is easy to read. The other buildings come over the campaign: each kill adds 1 to the stores (there used to be a separate "salvage" count; old saves add it to the stores), and so do the cargo pods (§3.4). (Owner's report: with 10 stores and buildings at 4, 3 and 3, the first build phase bought the lab, the infirmary and the workshop at once, so there was nothing to choose.) Dropping is irreversible and asks for confirmation.

After each mission, thorn spreads 6 + 3 × (missions so far) tiles. It grows from existing growth and trees, never on water, burned ground, or the apron, and leans toward the colony.

### 3.4 Cargo pods

Four cargo pods scattered on landing, one out along each approach, beyond the colony's edge: in the ravine (3 stores), by the west ford (2), on the south bank (3), and on the ridge pass (3). They are visible from the start, with a blinking beacon. During a mission, a colonist whose move passes over a pod (or ends on it) brings it in: its stores are added at once and it is gone for the rest of the campaign. Nothing else interacts with pods; they give no cover and do not block anyone.

They exist so there is a reason to leave the walls: a few stores for a walk toward where the creatures come from. The hint line mentions a pod when one is within the selected colonist's reach and nothing can be shot; the aftermath lists the stores brought in. Not in the description; added for the prototype.

### 3.5 How a campaign ends

The campaign goes on after a lost mission as long as one colonist is left. It is **won** when the last mission is held: the ship lands, and everyone on board goes home. Whoever was still outside is told of by name in the ending. If the beacon falls before anyone is on board, the ship flies on (**stranded**). If no one is left at the landing site, it is over at once (**fallen**). The ending names each colonist, what became of them, and what they learned. Couch Party Island is told that the campaign is won only for the first of these. A colonist who is taken and not found in the nest stays missing.

**After a loss.** The aftermath of every lost mission begins with two sentences: what decided it, and one thing to try next time. Both are worked out from what happened (`lesson.ts`): the battle notes who or what did each point of damage, and when. "The beacon fell on turn 6, 5 turns too soon for the ship. The Walking Hill did 14 of the 16 damage. It had been at it since turn 4." The advice names something that was not used: a grenade still in the pocket, a beacon that was never carried, legs that were not shot. A lost campaign also says in which mission it began to turn. There is no score and no blame.

### Departures from the description

| Description | Prototype | Why |
|---|---|---|
| Days between attacks, one assignment per day (§6) | One job per colonist per build phase; placement paid with build points | Owner's decision: build until done, then press Next mission |
| 40×40 map with a dry riverbed (§4) | 48×48, with cliffs, a river with fords, and a build area in the middle | Owner's decision |
| Only the quartermaster can request a drop | Any time in the build phase, no one needed | There is no quartermaster in the roster of four |
| The infirmary needs a medic | No staff needed | There is no medic in the roster of four |
| Shell shock: cannot be first into a room | Cannot end a move next to a creature | There are no rooms |
| Burned lungs: coughs and gives away position | Creatures within 8 tiles target them first | A mechanical version of "gives away position" |
| Signaller shows the next approach | The intent and the wave schedule are shown in the briefing; approaches only when each wave arrives | There is no signaller; the schedule is fixed and visible by the owner's decision |

---

## 4. Presentation and interface

Human things are boxes and right angles: walls, buildings, crates, rubble, the apron grid, and the interface icons. The world is curves: thorn as arcing tubes, rounded rocks and scree at the foot of cliffs, Grazers with curved spines, segmented Rootcrawlers, and round hostile markers.

The figures are drawn to be read at battle distance (about 50 pixels tall), in the toon style of Couch Party Island: few chunky parts, three-band toon shading and an ink outline. Colonists wear their role colour over the whole suit (rifleman orange, marksman blue, engineer yellow, xenobiologist green), with a round helmet showing a face that matches their portrait. Creatures have big glowing eyes and a clear silhouette: the Grazer's head and fanned quills, the Rootcrawler's shell segments and mandibles, the Thornback's low green bulk behind three bone plates, the Skimmer's wide pale wings over its own shadow, the Sporecaster's purple bulb on three thin legs, and the Walking Hill's four tree-trunk legs under a mossy back with a glowing heart. Figures walk, breathe, raise their weapons and flinch; creatures face the colony when they arrive. The battle map and the build map are the same view.

**The camera makes room for the interface.** When the squad is placed, when a turn begins, and when another colonist is selected, the game measures where its panels are and picks the view in which no colonist is behind one of them or off the screen, pulling back only if it must. In mission 6 it also takes in the whole Walking Hill when it can. Wave signs step aside for figures. `tests/ui.mjs` checks this in all six missions.

The ground is one soft surface: colours blend from tile to tile, one-level steps are grassy banks, and cliffs are boulders. No grid is drawn on it. Tiles only show where the selected colonist can walk (blue), as the outline of a dash (yellow), where a tool can place something, and where it is dangerous (red under the Hill, purple in spores). Each mission has its own light, fog, and weather. A shot has a muzzle flash, a tracer, a hit reaction, and debris; a creature that dies falls away from the shot; heavy hits nudge the camera, unless the system asks for reduced motion. `?quality=low` leaves out shadows, antialiasing, and most particles, and keeps the light.

The land does not stop at the edge of the map. The river, the ravine, and the cliffs run on for 40 tiles and fade into
the mist. That land is out of bounds and looks it: it lies in shade from the last tile on, and rock and growth stand
along the border, with gaps only where the creatures come in. Low quality keeps the land and the border row, and leaves
out what stands further off. In the usual view over the colony a frame takes as long as before (measured with software
drawing: 112 against 110 ms on low, 255 against 255 ms on high); views at the edge take about a quarter to a half longer.

Models come from four Kenney packs (CC0; see `CREDITS.md`), chosen to keep the two languages apart. The colony's buildings, walls and guns come from the Space, Space Station and Blaster kits: boxy, recoloured into the colony's greys and orange. The world's rocks, cliff faces, trees, mushrooms and plants come from the Nature Kit with an "alien treatment" applied in code: purple, teal and crimson canopies, bone-pale or near-black trunks, smoothed surfaces, bent and twisted silhouettes, and a slow sway. Crates stay generated boxes, because the kits' containers are round. If a model fails to load, its primitive stand-in is drawn instead.

The HUD follows XCOM's layout so the map stays visible: an objective box top-left (target and its HP, turn, next wave), hostile markers top-right (click to aim), a three-line event feed that fades, the squad and the selected colonist bottom-left, abilities or build tools bottom-centre with number keys, and the commit button (End turn, Next mission, Start mission) bottom-right. The full log is a drawer (L). A context line above the ability bar always says what the selected colonist can do right now; every refused action (a move out of reach, a shot out of range or sight, an action with none left) says why; hovering an enemy shows the hit chance or the reason there is none. Clicking open ground always moves, even with a weapon chosen; right-click also moves. A how-to-play screen (H or ?) holds the full rules; it no longer opens by itself, because the hint line teaches one step at a time instead: in the first build phase, a low wall and then Next mission; in battle, what the selected colonist can do and why. On landing, the jobs list and the dissection panel stay hidden until there is something to choose or read. Hovering a tile you could move to shows the body-shot chance on each enemy you could then shoot (yellow when it would be flanked), or that the move leaves no action to shoot.

**Music and weather.** Everything is made on the spot (`src/ui/score.ts`, played by `src/ui/music.ts`); there are no
sound files. Between attacks it is warm: slow chords, and a lone voice now and then. In a mission the voice is gone and a
pulse sets in. It tells the player something: it gathers the more creatures there are and the closer they come (those
underground too), it runs while the world moves, a thin high note stays for as long as someone is down or in a Skimmer's
claws, and the Walking Hill is a tone you feel more than hear. Under it lies the mission's weather: birds far off, rain
and drops on tin, small voices at night, wind and grit, the choir of the nest, and thunder. It has a setting of its own,
and it falls silent when the page is not in front. `npm run score` plays each mood into an offline audio context and
measures it. No person has judged how it sounds yet.

**Saving.** The campaign is a plain-data snapshot (the random generator's state included), saved to the browser's local storage at every settled point: each build change, deployment, the start of each player turn, and after each mission. A restored campaign continues exactly as the original would have (`tests/save.test.ts`). A finished campaign clears its save. Saves carry a version number; an incompatible save is ignored, not misread. A save from the three-mission version (version 1) is read and goes on to six missions; a mission that was under way is finished by the rules it began with.

---

**A run is shown where it happens.** The camera also backs off to take in a Thornback that is about to run, and its lane: before, it could lie behind the squad's cards or off the screen in the one turn there was to answer it. Arrows light up along the lane; a frame marks the building; a sign says "−8 · when this turn ends" or "in 2 turns", and moves to the edge with an arrow when the building is out of view; the building's bar shows what it would lose. A wall or rock in the lane is marked "it crashes here". The line above the ability bar lists what the selected colonist can do, with the key for each. In the build phase the objective box names the building they come for, and the first wave's lanes are there to build in.

**A closed shell is named.** A Rootcrawler above ground is labelled "shell closed", and the hint says that bullets do 1 damage to it and what gets under it. Until now this was only on its hover card.

## 5. Balance

Measured with `npm run probe` (`SEEDS=50`, about an hour on a shared four-core machine; `-- -t missions` or `habits` alone takes ten minutes) over 50 seeded campaigns with scripted bots. A bot only uses what a player can see and do. It does not walk to cargo pods, retrain anyone, or plan more than one turn ahead, so these are lower bounds, not predictions of how people play. **No person has played these six missions yet.**

### Whole campaigns

| Bot | Held / played, missions 1 to 6 | Campaigns won | Lost at the last mission | No one left | Dead / taken per campaign |
|---|---|---|---|---|---|
| **Careless:** stands still, shoots the body, builds and learns nothing | 45/50 · 0/50 · 0/43 · 0/42 · 0/42 · 0/0 | 0 | 0 | 50 | 2.48 / 1.52 |
| Guards the target, takes the best shot, repairs the habitat | 50/50 · 0/50 · 0/0 · 0/0 · 0/0 · 0/0 | 0 | 0 | 50 | 4.00 / 0.00 |
| **Average:** builds and learns, but forgets the answer to the new creature every other time | 50/50 · 38/50 · 41/44 · 31/44 · 29/44 · 11/31 | 11 | 19 | 20 | 1.48 / 0.42 |
| Average, but never uses walls or shouts in battle | 50/50 · 38/50 · 40/44 · 30/44 · 27/44 · 11/31 | 11 | 19 | 20 | 1.52 / 0.44 |
| Average, but none of the new answers of missions 5 and 6 | 50/50 · 38/50 · 41/44 · 30/44 · 22/44 · 6/22 | 6 | 16 | 28 | 2.02 / 0.34 |
| **Careful:** moves, answers each species, builds, and learns | 50/50 · 46/50 · 46/46 · 43/46 · 42/46 · 32/44 | 32 | 10 | 8 | 0.62 / 0.12 |
| Careful, and puts the beacon where the Hill starts furthest away | 50/50 · 46/50 · 46/46 · 43/46 · 42/46 · 37/44 | 37 | 6 | 7 | 0.56 / 0.14 |
| Careful, but never uses walls or shouts in battle | 50/50 · 46/50 · 46/46 · 43/46 · 43/46 · 32/45 | 32 | 11 | 7 | 0.56 / 0.10 |
| Careful, but never carries the beacon | 50/50 · 46/50 · 46/46 · 43/46 · 42/46 · 22/44 | 22 | 22 | 6 | 0.52 / 0.08 |
| Careful, but none of the new answers of missions 5 and 6 | 50/50 · 46/50 · 46/46 · 39/46 · 33/46 · 14/33 | 14 | 19 | 17 | 1.20 / 0.22 |
| Careful, but learns nothing | 50/50 · 43/50 · 44/45 · 37/45 · 34/45 · 17/35 | 17 | 17 | 16 | 1.12 / 0.36 |

- Mission 1 is the gentle introduction: standing still holds it in 45 of 50 campaigns. From mission 2 on, standing still does not work.
- What the squad learns helps: 32 wins against 17 on the same 50 seeds.
- **Missions 5 and 6 before and after.** Before their new answers, the careful bot held 33 of 46 and 17 of 33 and won 17 campaigns; the average one 16 of 44 and 3 of 16, and won 3. No creature was made weaker for this; the Hill breaks buildings in its way a little faster than before (6 a turn, not 5), and the squad now has to climb on board as well. Bots that ignore the new answers do as they did before (14 and 6 campaigns).
- **What the bots are assumed to do.** The careful one always reads the signs. The average one uses the new answers in half its turns, like everything else it has learned. Nothing shows that people will do either.
- **On 50 campaigns that nothing was tuned on** (seeds 201 to 250) the gain is there, but smaller: the careful bot wins 34, and 23 without the new answers; the average one 16, and 9 without. Mission 5: 39 of 48 against 36, and 30 of 46 against 24. Mission 6: 34 of 45 against 23 of 37, and 16 of 32 against 9 of 24.
- The rule for when the careful bot carries the beacon was tuned on these measurements. Its first version carried too eagerly and held mission 6 on its own in 2 of 50 without learned skills; the forecast did not count Grazers at the beacon then. Carrying at the wrong time still loses the mission.
- Someone taken in mission 4 can be rescued in mission 5, and seldom is by these bots: 2 of the careful bot's 6 came home, and 6 of the average one's 21.

### What each mission asks for

Each mission on its own, 50 seeds, from a colony that has lost nobody and has learned one thing after each mission before.

| Mission | What the player has to do differently | Careless | Average | Careful | What the careful bot does there |
|---|---|---|---|---|---|
| 1 First light | Take cover, shoot them on the way in | 42/50 | 50/50 | 50/50 | Stays put: 0.8 tiles a turn, half shots and half Overwatch |
| 2 Under the walls | Hold fire, wait, and lead them with noise into a trap | 0/50 | 46/50 | 50/50 | 68% of its actions are Overwatch (48% in mission 1), and it stands 6.3 tiles from the middle |
| 3 Until sunrise | Slow them by the legs, break their runs, get to their side, and play for time | 0/50 | 38/50 | 50/50 | 20% of its actions are leg shots (0% in missions 1 and 2) |
| 4 The takers | Nobody stands alone, or in the open on the side they come from | 0/50 | 44/50 | 50/50 | The nearest friend is 1.1 tiles away (2.2 in mission 1) |
| 5 The nest | Leave the colony, spread out, and burn something down | 0/50 | 41/50 | 49/50 | 3.5 tiles a turn, 16.9 tiles from the middle, 40% of its actions are fires and 21% grenades or the flamer |
| 6 The walking hill | Bring it down by the legs, then shoot the heart; get out of the red | 0/50 | 8/50 | 38/50 | 22% of its actions are leg shots, 19% are Overwatch, and it carries the beacon when that wins two turns or more |

**Mission 3, and the answers added to it.** The average bot used to hold it in 28 of 50, and lost it to the run: in 20 of 22 lost games a Thornback had reached the building, against 2 of 28 held ones. There was one turn between the red lane and the impact. Someone could nearly always have shot the legs in that turn (in 511 of 512 cases); instead they shot at the plates. The same bot, on more seeds:

| Average bot in mission 3 | Held |
|---|---|
| Never uses walls or shouts in battle (as before) | 127/200 |
| Walls, no shouts | 142/200 |
| Shouts, no walls | 164/200 |
| Both, and forgets them as often as everything else | **160/200** |
| Both, and heeds the red half the times it would have forgotten | 191/200 |

(`MISSION=3 SEEDS=200 npm run probe -- -t missions`. The careless bot holds 0 of 200, the careful one 200 of 200.) The last row is an assumption, not a finding: it says what clearer warnings are worth *if* people act on them that often. Walls add little on their own because this bot has spent its stores before the mission starts; a wall is for those who keep one back. The bot does not use the forecast in the build phase or the orange lane at all.

### What each habit costs

One mission on its own, 50 seeds, from a colony that has lost nobody and has learned nothing. The bot is the careful one, with one answer switched off.

| Mission | Habit | Held | Down or dead | Taken | Building left |
|---|---|---|---|---|---|
| 2, Rootcrawlers | Never uses Overwatch | 25/50 | 2.06 | 0.00 | 49% |
| | On Overwatch, but everyone keeps moving | 50/50 | 0.64 | 0.00 | 93% |
| | On Overwatch, all silent | 46/50 | 0.72 | 0.00 | 76% |
| | On Overwatch, and one makes noise | **50/50** | 0.52 | 0.00 | 92% |
| 3, Thornbacks | Stands still, shoots the body | 0/50 | 0.00 | 0.00 | 0% |
| | Plays with sense, but always shoots their body | 0/50 | 0.00 | 0.00 | 0% |
| | Forgets everything, but shouts and puts up walls | 6/50 | 0.08 | 0.00 | 4% |
| | Always shoots their body, but shouts and puts up walls | 16/50 | 0.00 | 0.00 | 14% |
| | Legs, sides, and grenades, but no eye for the run-up | 37/50 | 0.02 | 0.00 | 43% |
| | All of that, and breaks their runs | 49/50 | 0.00 | 0.00 | 72% |
| | And walls and shouts too | **50/50** | 0.00 | 0.00 | 73% |
| 4, Skimmers | Stands still, shoots the body | 0/50 | 0.00 | 2.00 | |
| | Plays with sense, but spreads out | 1/50 | 0.40 | 1.56 | |
| | Always next to someone | 48/50 | 0.00 | 0.14 | |
| | Next to someone, and something solid on the side they come from | **48/50** | 0.02 | 0.16 | |
| 5, Sporecasters | Stands still, shoots the body | 0/50 | 3.52 | 0.00 | |
| | Plays with sense, but sticks together, clouds or not | 16/50 | 2.80 | 0.00 | |
| | Apart, and out of the clouds, but none of the new answers | 50/50 | 0.90 | 0.00 | |
| | All of it, but no eye for who is bitten next | 47/50 | 0.50 | 0.00 | |
| | All of it, but never aims the flamer or a grenade at the nest | 49/50 | 0.88 | 0.00 | |
| | All of it | **45/50** | 0.66 | 0.00 | |
| 6, the Walking Hill | Stands still, shoots the body | 0/50 | 0.00 | 2.00 | 0% |
| | Carries the beacon, and nothing else | 0/50 | 0.00 | 0.00 | 0% |
| | Plays with sense, but shoots the Hill anywhere | 9/50 | 0.14 | 0.00 | 3% |
| | Its legs, then its heart, but never carries the beacon | 22/50 | 0.08 | 0.00 | 20% |
| | Its legs, then its heart, and carries the beacon | **29/50** | 0.12 | 0.00 | 20% |

In mission 5 on its own, with a healthy squad, the new answers do not show in what is held; the last four rows are within what chance can do. They show in whole campaigns, where the squad comes hurt (42 against 33 of 46). Those who never aim at the nest gain from the new rule too: a grenade thrown at Grazers beside it burns it as well. Without that they hold 45 of 50, as before.

Missions 4 and 5 ask for opposite things on purpose: what keeps you safe from Skimmers feeds the spores. In mission 6 both are on the map.

### The other landing sites

Whole campaigns, 16 seeds each, the careful bot (`SITE=island SEEDS=16 npm run probe -- -t campaigns`). With 16 seeds, differences of a few campaigns are within what chance can do.

| Site | Held / played, missions 1 to 6 | Won, beacon near the middle | Won, beacon where the Hill starts furthest away |
|---|---|---|---|
| The valley | 16/16 · 15/16 · 15/15 · 11/15 · 11/15 · 5/11 | 7 | 5 |
| The river island | 16/16 · 15/16 · 16/16 · 13/16 · 9/16 · 6/9 | 0 | 6 |
| The thicket | 16/16 · 13/16 · 12/13 · 12/13 · 10/13 · 4/10 | 4 | 4 |

(Held / played is from the runs with the beacon far away, from before walls and shouts in battle.) With and without those two, 30 seeds each, the average bot holds mission 3 in 23 against 21 of 27 on the island, and in 24 against 16 of 29 in the thicket; the careful one in 28 of 29 against 29 of 29, and 25 of 26 against 23 of 26. Later missions move by up to three campaigns either way, which is within what chance can do. The first island had fords 3 tiles wide, and the bot held mission 5 there in 3 of 19 when the nest was north or south; with wider fords, in 14 of 19.

With the new answers of missions 5 and 6 (16 seeds, beacon near the middle), the careful bot holds mission 5 in 12 of 16 and mission 6 in 7 of 13 on the island and wins 7 campaigns; in the thicket 11 of 13, 11 of 11, and 11. Without them it wins 0 and 5. The average bot wins 3 and 5.

### Crews

Whole campaigns, 12 seeds each, the careful bot (`CREW=okafor,brandt,watanabe,abrams SEEDS=12 npm run probe -- -t onecrew`). The bot lays few snares and never pushes anything off a cliff on purpose, so it undersells the Breacher and the Pathfinder. With 12 seeds, two or three campaigns either way are chance.

| Crew | Won | Missions held |
|---|---|---|
| Rifleman, marksman, engineer, xenobiologist (the first four) | 10 | 96% |
| Rifleman, marksman, breacher, pathfinder | 11 | 97% |
| Rifleman, marksman, breacher, signaller | 9 | 93% |
| Rifleman, engineer, xenobiologist, pathfinder | 9 | 90% |
| Rifleman, breacher, medic, signaller | 8 | 88% |
| Engineer, breacher, pathfinder, signaller | 5 | 83% |
| Breacher, pathfinder, medic, signaller | 1 | 71% |
| Engineer, xenobiologist, medic, signaller | 1 | 59% |

Few guns make a hard campaign. That is meant, and the screen says so when fewer than two of the four are trained to fight.

### Dares

`npm run probe -- -t dares`: how often the careful bot keeps a dare it does not know about, one mission on its own, 50 seeds. So these show what happens without trying, not how hard a dare is.

- Kept in 30 to 50 of 50: More of them (missions 2, 3 and 4: 47, 50, 32), Everyone on their feet (missions 2, 4 and 5: 37, 49, 34), Let them come and Hardly a scratch (37 each), None see the sun (35), Fire and thunder in mission 5 (34), All hands in mission 4 (34), Feet on the ground (30).
- Kept in 14 to 22 of 50: All hands and Fire and thunder in mission 2 (22, 14), Burn it early (20), All aboard (16).
- Kept in 0 to 4 of 50: Between the eyes (0, 0, 2), Bring down the hill (0), Let them come in mission 4 (0), Silence the choir (3), Fire and thunder in mission 3 (4). The bot hardly aims at heads and saves its grenades; whether a person can bring down the Hill in time has not been shown.
- Burn it early used to mean turn 5. With grenades and the flamer reaching the nest, that was kept in 44 of 50 without trying, so it now means turn 3.
- Left out after measuring: More of them in mission 5 (held 3 of 20 instead of 15), and in the valley Everyone on their feet in mission 3 and Hardly a scratch in mission 2 (both 20 of 20 without trying).

### What the numbers do not show

- **In mission 2 the noise matters less than the waiting.** Going without Overwatch loses half the missions. Whether one colonist makes noise or everyone is silent is 50 against 46, which is within what chance can do; the clearer difference is the building, which keeps 92% against 76%.
- In whole campaigns, mission 2 cost the average bot more people when Rootcrawlers got ears (2.42 dead per campaign against 1.66), because the diggers go for colonists and no longer only for the building.
- Mission 6 became easier when Rootcrawlers got ears (35/50 against 22/50 for the careful bot then): its one Rootcrawler now follows noise away from the beacon.
- **Standing behind something in mission 4 does not show in what is held** (47 against 48 of 50). It halves how often someone is left alone (0.9 against 2.3 times a mission, 120 seeds, before the last waves grew), but the bot spends shots to get there. Getting back together at once is what the drag really asks for.
- With what they have learned, the careful bot still holds missions 3 and 4 nearly every time when each is played on its own (49 and 50 of 50). In whole campaigns, with hurt and missing people, it holds mission 4 in 43 of 46, where it used to hold all 46.
- **Walls and shouts are no way round learning the creature.** With those alone, and nothing else, mission 3 is held in 6 of 50.
- In whole campaigns they change little (41 of 44 against 40 of 44 in mission 3): there the building they come for has usually been standing for a while and has walls. They matter when something new and thin-walled is the target.
- Whoever was run over used to be thrown further down the same lane at times, and hit twice. They are now thrown out of it. That is why the bot with no eye for the run-up holds 37 instead of 33, and loses fewer people (0.02 against 0.28).
- Mission 2 is the weakest of the early ones for the average bot (38 of 50 in campaigns). It shoots at closed shells when it forgets. The game now says so on the spot; whether that helps people has not been shown, and a bot cannot show it.
- Nothing was measured with the help setting on.

Tuning when Rootcrawlers got ears: with their old slam damage of 3 the careful bot won 16 campaigns of 50 instead of 22, so it is 2. Waves of 2 and 3 Rootcrawlers let the bot without Overwatch hold 43 of 50, and waves of 3 and 4 cost the average bot 1.44 colonists a mission, so it is 3 and 3.

Tuning of missions 3 and 4 (both were held 50 times out of 50 by the careful bot, with one rule each and nothing that disturbed it): the run-up and the drag, 13 → 15 Skimmers in mission 4, and a second Thornback in mission 6, where the run-up had made things easier (a stunned Thornback is a gift). A first version had Skimmers knock people *away* from them; it did nothing, because from outside that is into the group. A drag and a snatch in the same enemy turn was tried and dropped: the player had no turn to answer. Losing mission 4 used to end the campaign if everyone was in the air at once, against what the briefing says; now they take half, and the rest go on.

Tuning on the way to six missions: Rootcrawler gnaw 2 → 3, with the soft underside as the answer, and more of them in mission 2 with fewer Grazers; mission 4 from ten Skimmers and three Grazers to thirteen and one, because the Grazers did most of the harm and pairing up did not pay; snatch chance 80 → 90 and flight 6 → 8; Skimmer aim with its claws 75 → 50; Skimmer claw damage 2 → 1; nest from 5 fires to 8 (it burned down in under four turns); spore damage from a flat 2 to 1 for each colonist in the cloud. Earlier tuning, for the three-mission version: habitat HP 14 → 20; dropped buildings 8 → 12 HP; Rootcrawler HP 8 → 7 and gnaw 3 → 2; Keeled chest −2 → −1 body damage; losing the habitat costs half the stores instead of all of them; starting stores 10 → 6 and every building 4 stores, so the first build phase is one building or walls, not everything.
