# Kill the Killer mechanics

## Lobby

- **Play** opens the lobby. It lists public rooms that are waiting to start and shows each host, game mode, and occupied slots, including bots. The list refreshes while the lobby is open. Full rooms stay visible with their **Join** button disabled.
- **Create** opens a new public room. The eye beside **Room** lets the host switch between public and private. Private rooms are accessed using the invite code through the lobby's **Join** button.
- New rooms start in **Chill**, which supports humans and bots and returns players to Home after the winner sequence. The host can choose **Ranked** in the room header. Ranked requires at least two distinct human accounts and disables bots. Confirm switching to Ranked to remove any existing bots. Changing the room type clears all human ready states.
- The lobby shows each public room's **Ranked** or **Chill** badge beside the host's name. The room type is locked once the match begins.
- **Start** locks the room and displays **Loading City** or **Loading Park**. The match clock and simulation begin after all humans finish loading the selected map. Bots count as loaded automatically. A reconnecting player must confirm loading again.
- A player who leaves during loading, misses the 60-second deadline, encounters a load error, or stays disconnected beyond the reconnect window returns to Home. If the host leaves, another human takes over. When enough players remain, the match starts and the combat feed shows **PlayerName disconnects** for each departure. If fewer than two participants remain, the room reopens with a startup message.
- During a Ranked match, only the host can use **Exit** in the pause menu. Exit pauses the match for a **Stop** or **Continue** vote. The host starts with a Stop vote. Every human, including spectators, can vote or change their choice while the ballot is open. Votes resolve when everyone has voted or 15 seconds pass. Uncast ballots are ignored. Continue or a tie resumes play. A Stop majority returns everyone to Home and skips the winner sequence and Elo changes.
- Human player slots show a faint still of the player's saved rank model. Hover or focus a slot to see its floating animation. Reduced-motion mode uses a still preview.

## Map distance

One meter is 100 map pixels. Combat uses the map coordinates under each model's feet, and screen size or zoom does not change the range.

| Distance | Map pixels |
| --- | ---: |
| 1 cm | 1 |
| 10 cm | 10 |
| 0.5 m | 50 |
| 1 m | 100 |
| 3 m | 300 |
| 10 m | 1,000 |

## Game modes

### Last Man Standing

**Objective.** Be the last surviving player.

- The match starts with three minutes. If more than one player is alive when time expires, add one minute of overtime and repeat as needed.
- At the start of the match, every player is assigned one other player as their target. Each player is also the target of exactly one killer.
- Players can blend in with the crowd or use hiding spots to stalk or surprise their target.
- A player can stun their assigned killer for three seconds. The stunned player keeps their current target, and all target assignments stay in place.
- After a player kills their assigned target, assign them a new target if the match is still active. Keep assignments one-to-one among surviving players.
- Eliminated players become spectators and can switch areas. They see all visible players and NPCs in the watched area, with the same rendering for each. Players inside hiding spots remain private.
- When two players remain, they are each other's target. The first to eliminate the other wins.

### Hitman

**Objective.** Earn the highest score in a three-minute match.

- Each player has an assigned target. Several killers can be assigned the same target and race to eliminate them first. A player who kills their assigned target receives a new one.
- Eliminated players respawn five seconds after the lethal click. The view stays black until respawn, then fades in over 0.5 seconds. Respawn selects a random area and a valid position inside its green playable boundary, then returns control in the idle pose.
- A player can stun their assigned killer or killers for three seconds. A hunter who is stunned by their own assigned target receives a different living target when one is available. Other punches preserve target assignments.
- Each player has a three-bar Profile meter. More filled bars mean a lower profile, and lower-profile target kills award more points. Highest score wins, followed by fewest deaths and then fewest penalties. Players still tied share the win. Only eliminations completed by the deadline count.
- The scoreboard shows each player's Score, Kills, Deaths, and Penalties. Only scored assigned-target kills count as kills. Every player elimination counts as a death, and each NPC penalty counts as one penalty. The victory screen shows all winners or the four stats of the sole winner.

| Kill rating | Profile meter | Points |
| --- | --- | ---: |
| Assassin | Max (100%) | 400 |
| Hitman | 3 full bars (99%) | 300 |
| Secret Agent | 2 bars | 200 |
| Brawler | 1 bar | 100 |
| Warfreak | 0 bars | 50 |

#### Profile Meter

The meter has three bars of 33 percentage points each. The bars fill at 33%, 66%, and 99%. The final percentage point brings the meter to Max at 100%.

Each player starts the match at 33% (one full bar) in modes that use the meter. The meter resets to 0% whenever a new target is assigned after the player kills their previous target or is stunned.

The HUD shows a 100 × 15 px meter at the upper left, with dark blue, blue, and light blue segments that fill at 33%, 66%, and 99%. Segment fills animate as the value changes. At 100%, the label reads **Max**. The upper-right **Kill** card shows the assigned target's name and a crop of their stickman face.

| Player behavior | Change per second (percentage points) |
| --- | ---: |
| Standing still | +1 |
| Walking near walking NPCs | +2 |
| Standing with or near a crowd | +5 |
| Dancing near a musical object or interaction | +3 |
| Sitting | +8 |
| Sprinting | −8 |
| Walking away from walking NPCs or a crowd of NPCs | −1 |
| Entering or leaving a hiding area | −5 |

A successful nonlethal punch or stun immediately deducts 10 Profile points from the attacker, down to zero. Killing an NPC immediately deducts 20. Hitman scores assigned-target kills using the killer's Profile before reassignment resets the meter. The HUD shows the running score and briefly displays the rating from each scored kill.

### NPC rules for both modes

- Each NPC kill starts or refreshes a 10-second penalty. The penalized view is grayscale with slight blur, horizontal smearing, and distortion. The player's stickman retains its color and has a pulsing 4 px red outline. Other players and spectators in the area see the red outline whenever that model is visible. At expiry, the glow stops and the grayscale, blur, smearing, and distortion fade over 0.5 seconds. With reduced motion, the glow and distortion stay steady.
- While the penalty is active, **IN PENALTY** blinks at the top of the play area in white with a thick black outline. **Blurred/Distorted Vision** and **Location Exposed to All** stay visible in grey beneath it. With reduced motion, the heading stays visible too.
- Unpenalized players and spectators see **PlayerName at AreaName** in the upper-left of the play area. Each NPC kill adds a notice that follows the player's current area and expires 10 seconds after that kill. The fourth active notice drops the oldest without clearing the associated player's personal penalty.
- A penalty follows the player through area changes and reconnects. While waiting to respawn, notices show the previous area. Respawning clears the penalty, sound, outline, and location notices in both modes. This includes Last Man Standing respawns after accidental Tear Gas, vehicle hits, and police busts. In Hitman, the penalty still counts on the scoreboard. Leaving the room removes that player's notices.
- Killed NPCs respawn and may use the same model or a different one.

## Ranking system

### Elo rank ranges

| Rank | Elo points |
| --- | ---: |
| Unpaid Intern | 1–100 |
| Junior Eliminator | 101–200 |
| Human Removal Associate | 201–300 |
| Senior Problem Solver | 301–400 |
| Termination Manager | 401–500 |
| Director of Casualties | 501–600 |
| Chief Elimination Officer | 601–700 |
| CEO of Death | 701–850 |

Accounts start at 1 Elo and stay within 1–850 Elo. **Career** on Home shows the animated rank model, the current rank, and the Elo fraction inside the progress bar. Reduced-motion mode uses a still model. **Level** and **Past Missions** are coming soon.

### Match performance

Only Ranked matches use the formulas. They use the player's final human placement and eligible combat performance. Both require at least two humans because placement is divided by `N - 1`.

| Variable | Meaning |
| --- | --- |
| `N` | Number of distinct human accounts at match start |
| `R` | Final placement among humans, with 1 for first place |
| `K` | Valid kills against human players |
| `D` | Deaths caused by another human player in Hitman |

In Hitman, Elo placement uses points from valid human kills, then fewer human-caused deaths, then fewer penalties. Last Man Standing uses survival order and ignores temporary respawns for placement. Ties share a placement. Players who leave while active or exceed the reconnect grace period place below finishers, with later departures ahead of earlier ones. A Last Man Standing spectator who leaves retains their survival placement.

#### Hitman

Placement contributes 65% of the score, and kill/death performance contributes 35%. The kill/death denominator is at least 3.

```text
S_H = 0.65 * (2 * (N - R) / (N - 1) - 1)
    + 0.35 * ((K - D) / max(3, K + D))
```

#### Last Man Standing

Placement contributes 75% of the score, and kill performance contributes 25%. Divide kills by half the number of opponents rounded up, then cap that ratio at 1.

```text
S_L = 0.75 * (2 * (N - R) / (N - 1) - 1)
    + 0.25 * (2 * min(K / ceil((N - 1) / 2), 1) - 1)
```

### Final Elo change

Use the score `S` from the match's mode (`S_H` or `S_L`). Round the gain or loss to a whole point, then add the signed change to the player's current Elo.

```text
ΔElo =  round(25 * S)       if S >= 0
ΔElo = -round(20 * abs(S))  if S < 0

New Elo = clamp(Current Elo + ΔElo, 1, 850)
```

Ranked results show the account's saved Elo change after the winner sequence. The progress bar starts with a gain or loss sound when Elo changes. A promotion or demotion plays its own sound when the animation finishes. An unchanged Elo result plays no rank sound. After the animation, choose **Exit** or wait 30 seconds to return to Home. Chill matches skip Elo calculation and return to Home after the winner sequence.

## Perks

- Open **Perks & Inventory** from Home to equip up to two different perks. Select a slot, then select a perk from the carousel. Selecting the same perk again clears that slot. Moving a perk to the other slot leaves its previous slot empty. The browser saves your perks and applies them when you create or join a room.
- The Inventory tab starts with Fist, Poisoned Blowgun, Smoke, and Rock. Moving an item to another compatible slot leaves its previous slot empty. The browser saves your inventory choices, including slots you clear, and applies them when you create or join a room.
- The Gas Mask removes the smoke effect from other players' clouds. When Antidote prevents a lethal blowgun poison from killing a player, **Antidote Applied** floats above the survivor in lime green with a 2 px black outline. Only the survivor and the hunter who fired the shot can see it. When Helmet blocks a punch or Rock stun from the wearer's assigned target, the wearer plays the pre-stun animation and can keep moving. **Helmet Perk** floats above the wearer for them and the attacker. Extra Ammo can shorten the Poisoned Blowgun's next cooldown to 3 seconds.
- Roller Skates increase walking and sprinting speed. Gomu Gomu sets normal melee reach to 44 map pixels for every melee weapon. Athletic cuts sprint drain to 14 points per second, recovers 10 points every 2 seconds, and restores 45 points per second while seated.
- While standing still or sitting, Prey Instincts marks visible assigned hunters in grey and Predator Instincts marks the visible assigned target in red. The tint grows stronger as distance closes. Only the wearer sees these tints.
- Dodgeball Artist gives a 25% chance to dodge a Fist, Poisoned Blowgun, or Rock attack at impact. **Dodged 😆** floats above the wearer for them and the attacker. X-Ray Vision checks every 10 seconds spent in an area with hiding spots. If anyone is hiding there, it has a 25% chance to privately reveal one of them for up to five seconds.
- Intimidation adds a scratched, dark vignette and a centered **Intimidated** message for three seconds to other living players within 100 map pixels of an assigned-target kill. Gluttony grants ten seconds of immunity to new NPC penalties after five completed servings in a row. A broad red glow pulses around the screen during rage and stays steady with reduced motion enabled. Combat, item use, and other activities reset the serving streak. Walking between stalls lets the streak continue.
- Assassin rolls a 30% chance on entry to a hiding spot. A successful roll allows the Poisoned Blowgun to fire without leaving hiding. If the player fires from hiding, the location feed shows their current area to everyone for five seconds after they exit. An NPC killed by that shot adds no NPC penalty.
- The two perk slots appear beside the inventory on desktop and between Pause and the assigned target on mobile. Empty slots show a faint white question mark. Equipped perks show their icons with a thick yellow outline when the perk takes effect.

## Stamina

- Each player has a maximum of 100 stamina points.
- Players sprint at 181.5 map pixels per second and consume 20 stamina points per second. A full meter supports five seconds of continuous sprinting.
- Players recover 10 stamina points every three seconds, up to the 100-point maximum.
- Sitting on a seat restores 30 stamina points per second, up to the 100-point maximum.
- Each successful food or drink store interaction immediately restores 10 stamina points, up to the 100-point maximum.
- A kill or stun consumes 30 stamina points per action.
- The blue stamina bar animates as stamina drains and recovers. It updates immediately when reduced motion is enabled.

## Player controls

| Category | Input | Action |
| --- | --- | --- |
| Movement | `W` | Move up |
| Movement | `A` | Move left |
| Movement | `S` | Move down |
| Movement | `D` | Move right |
| Movement | `Left Shift` | Sprint |
| Interactions | `E` | Interact or hide |
| Interactions | `F` | Toggle the Actions wheel |
| Inventory | Hold `G` or hold **Attack** on mobile | Arm or disarm the equipped item's active skill |
| Combat | Click or tap an eligible model with Butterfly Knife armed | Teleport to the model |
| Inventory | `1` | Equip the melee slot |
| Inventory | `2` | Equip the ranged slot |
| Inventory | `3` | Equip the first utility slot |
| Inventory | `4` | Equip the second utility slot |
| Mouse | Mouse movement | Move the pointer |
| Mouse | Left click | Use the equipped item |
| Mouse | Right click a nearby player | Punch to stun that player |
| Touch | Tap **Stun** with a ranged or utility item equipped | Punch the closest model in range. Selecting an NPC shows **NPC** above that model. |
| Menu | `P` or **Pause** | Open the pause menu |
| Menu | Hold `Tab` or tap **Scoreboard** on mobile | View match stats in Hitman or survival status in Last Man Standing. Release Tab or tap Close to dismiss. |
| Spectating | `←` / `→` | Watch the previous or next area in map order. |

**Settings** groups the sound and music sliders under **Volume** and lists general keyboard, mouse, and touchscreen shortcuts under **Controls**. Both tabs use the same pane size and are available from the home screen and the pause menu.

## Map assets

Park is the first gameplay map. Its six areas each have two files in their folder under `assets/maps/park/`.

| File | Purpose |
| --- | --- |
| `template.gif` | Animated scene artwork used during gameplay. |
| `guides.png` | Reference image that marks area exits, playable space, interactions, hiding spots, NPC spawn spots, and objects that become transparent. |

Each guide matches its own template's dimensions. The areas use different image sizes, so guide positions are relative to their corresponding template.

## Guide legend

| Marker | Gameplay meaning |
| --- | --- |
| White filled box | Area exit. The left exit leads to the previous numbered area, and the right exit leads to the next numbered area. |
| Green outlined box | Playable space where players and NPCs can spawn and move. |
| Orange outlined box | An interaction spot. |
| Grey outlined box | A hiding spot. |
| Blue filled box | An NPC spawn spot for a small group or one NPC. |
| Wavy grey line | A foreground object drawn at 80% opacity when it overlaps a model behind it. A player or NPC whose feet reach the object's front edge is drawn fully in front of it. |

- **NPC spawn spots.** Each blue marker spawns one to three NPCs, chosen randomly. A lone NPC faces left or right at random and loops one randomly selected `phone_surfing` animation. Groups stand close together in distinct colors and loop all three talking clips. Two talkers always face each other. In groups of three, the outer two face inward and the middle talker faces left or right at random. Both animations play at 80% of their source speed.
- **Hiding limit.** Players can stay in a hiding spot for up to 10 seconds. When the timer expires, the player automatically exits the spot. This prevents camping.
- **Hiding cooldown.** Leaving hiding starts a five-second cooldown for that player across all hiding spots. It applies to manual exits, automatic exits, and exits caused by combat. The interaction prompt shows the remaining time near a hiding spot.
- **Hiding preview.** Only the hiding player sees their translucent model inside the spot. The preview stands when the spot is taller than the area's standing model. It sits when the spot is the same height or shorter.

## City

- Choose **City** in the lobby to play Last Man Standing or Hitman. The areas progress from Café to Bank, Bus Stop, Police Station, Art, and Trash. Crossing the inner edge of a white guide strip takes the player to the neighboring area and preserves their position relative to the sidewalks and road.
- Sidewalk A is in the foreground and Sidewalk B is across the road. Players can walk or sprint across both lanes. Lane 1 carries leftbound traffic and Lane 2 carries rightbound traffic.
- Each City area uses the `cars` lane settings in `data/maps/city.json` and the yellow lane rectangles from its guide. Vehicle width has increased by another 30%, for a cumulative 69% increase over the original lane-fitted width. Width and height are capped by the lane box so the tires stay within it. The lane's side edges limit where vehicles enter, exit, and collide. A burst of one to three vehicles spawns every randomly selected 10, 15, or 20 seconds. Spawns are staggered by at least 0.8 seconds, with at least 1.5 seconds and 18 map pixels of clearance between vehicles using the same lane. Traffic is shared by everyone in the area. Vehicles are fully opaque and hide whatever portion of a model they cover from the front.
- A moving vehicle hits a player whose feet enter its tire footprint. The collision accounts for the width of the player's stance and close contact with the bumpers, so a player can be hit while standing in its path or running into its front or side. Collision stays inside the lane rectangle. The impact knocks the model up to 24 map pixels in the vehicle's direction. The front or rear bump animation plays for nearby players, then fades after one second. The hit player sees the Killed animation with **By a car...idiot**. Traffic deaths respawn after five seconds in both modes and leave kills, deaths, and scores unchanged.
- City uses the marked green regions for movement. Open sidewalks meet the road across the curbs. Unmarked gaps, including the space by the Bank stall and the gap between the Art sidewalks, block movement. NPCs and bots route around these gaps.
- Each City area defines `model_depth_scale` in `data/maps/city.json`. The `far` and `near` anchors use the original guide's pixel rows at the road-facing sidewalk edges. Characters interpolate between `0.75` on Sidewalk B and `1.0` on Sidewalk A, multiplied by the area's `model_scale`. The renderer uses the same scale for the sprite, shadow, bench alignment, and pointer selection.
- Players and bots spawn and respawn on sidewalks. Each blue marker spawns one to three crowd NPCs. The area's `walking_npcs` setting controls how many walkers can be active. Walkers enter from the sidewalk ends.
- The Hotdog Stand and Taho stall use the existing food action. The Bus Stop bench seats four, and each Trash bench seats two.
- Killing an NPC or player at Police Station sends one officer out of the station door. The officer sprints after the offender for up to ten seconds and can follow them across City areas. Only the offender sees the blinking **Wanted! Run away or hide for N seconds** countdown.
- While wanted, the player sees pulsing red and blue lighting at the screen edges and the **Wanted!** countdown. These take priority over the penalty text, grayscale, blur, and local penalty outline. An active penalty still disables items and exposes the player's location. Its usual effects return if it outlasts the chase.
- A suspect can blend within 36 map pixels of NPCs by standing among a crowd or matching a nearby NPC's action. If the suspect sits, phone surfs, talks with a nearby crowd, or uses a configured hiding spot before the officer arrives, the officer still enters the suspect's area. If the suspect stays concealed, the officer idles there for five seconds before walking back. Revealing yourself before observation ends resumes the chase if time remains. A kill in the returning officer's current area starts a fresh chase.
- The officer busts a visible suspect within the normal Fist range. Nearby players see the officer attack, the suspect play their death animation, and the officer walk home. Only the suspect sees the **Busted** animation. In Last Man Standing, the suspect respawns after five seconds and keeps their target assignment, following the same rules as a vehicle hit. Hitman applies its usual respawn and death count.
- A ranged weapon can kill the officer and immediately end the chase. The shooter gets the standard NPC penalty with the private message **You killed a police officer.**
- City uses the shared in-game sounds for kills, stuns, items, crowd reactions, and penalties. Vehicle deaths and police busts use the kill sound. Pothole stumbles use the quick-stun sound. Area effects play to players in the same area and follow the SFX setting.
- Vehicle deaths and police busts appear in the combat feed as **A car killed PlayerName** and **PlayerName is busted**. The name uses the player's stickman color.
- Potholes in Trash are passive. Walking over one is safe. Sprinting over one plays `bump/back.gif`, carries the player two map pixels forward in the sprint direction from the stumble point, and stops them for one second. The same pothole becomes active for that player again once they move clear of it.

### City Art Painting

- Press **E** or tap **Interact** at Art Painting. **Arts** shows the latest 12 paintings showcased in the current match, with the artist’s name below each one.
- **Paint** opens a white canvas. Drag with the mouse or a finger to paint and use the color wheel to change the brush color. Reset clears the canvas, Undo removes the last stroke, and the check mark shares the painting in the gallery.
- **X** exits the activity and discards the draft. A combat hit or an effect that obscures the view can close the activity. Published paintings remain available until the match ends.

## Park

Park follows the numbered folder order from left to right. Main has only a right exit, and Carpark has only a left exit. The four areas between them have both exits.

| Order | Area | Asset folder | Orange interaction markers | Grey hiding markers |
| --- | --- | --- | --- | --- |
| 1 | Main | `1_main` | A: Buy Ice Cream. B: Right Bench. C: Left Bench. | — |
| 2 | Food Stalls | `2_food_stalls` | A: Left Bench. B: Right Bench. C: Cotton Candy. D: Takoyaki. E: Drinks. | — |
| 3 | Fountain | `3_fountain` | A: Left Bench. B: Left Middle Bench. C: Right Middle Bench. D: Right Bench. | — |
| 4 | Playground | `4_playground` | A: basketball shooting stall. B: firing range stall. C and D: speakers. | A and B: portable toilets. |
| 5 | Fireworks | `5_fireworks` | A: Left Picnic Table. B: Middle Picnic Table. C: Right Picnic Table. | — |
| 6 | Carpark | `6_carpark` | — | A: Blue Car. B: Red Car. |

The table lists the orange and grey markers in the guides. Interaction names, types, and descriptions come from the map data. Marker letters can repeat between categories, as with orange A and grey A in Playground.

Food Stalls uses the map key `food_stalls` and the asset folder `2_food_stalls`. [Park map data](data/maps/park.json)

### Park exploration

- The host can remove another player or bot with the **×** button on their lobby slot. The host can start with at least two occupied seats, including bots, once every human player is connected and ready. At match start, every player and bot is assigned a different random area and spawns inside its playable boundary. A full six-player room uses all six Park areas. Each occupied seat receives a random, unique stickman color for the session.
- Room bots start each match with two random perks, a random melee weapon, a random ranged weapon, and two different random utilities. They patrol Park and identify candidates using the assigned target's color and visible behavior. They can attack with their melee weapon, ranged weapon, or Rock and deploy equipped throwable effects when retreating. A bot can mistake an NPC or nearby seated player for its target, with the usual outcomes and penalties. Hitman bots use quiet periods to build Profile.
- Players can walk and sprint across the six areas using keyboard or touch controls. Stamina regenerates outside active sprinting. On phones, the view follows the player through areas wider than the screen.
- Use **E** or the touch **Interact** button near seats, speakers, and hiding spots. Seats use the sit pose and speakers use the dance animation. Interact again to stand, stop dancing, or exit hiding. Activity booths show information from the map data.
- Food stores play the stickman's `1_consume.gif` once over 1.35 seconds. Drinks stores play `drink.gif` once over 0.72 seconds. Players in the same area see the animation. The player eating or drinking sees a two-second floating confirmation and can move or act again when the clip ends.
- Speaker interactions loop all three dance clips in order until the player stops. Fountain's center bench fades when a model overlaps its wavy guide outline from behind.
- Press **F** or tap **Actions** to open the six-slot wheel. **Phone**, **Talk**, **Dance**, and **Scream** each loop a randomly chosen clip until the player moves, interacts, chooses another action, or enters combat.
- The bottom inventory bar shows the saved melee, ranged, and two utility slots in that order. Hover or touch and hold a slot to see its item name and effect. A thick yellow outline marks the equipped item. Players start with their first filled slot equipped.
- Click or tap an inventory slot to equip its item. Desktop players can also use keys **1** through **4**, and mobile players can cycle items with the inventory arrows.
- The bottom of the seated model's hips rests on the orange guide box's bottom edge, with the legs extending naturally below. The map's `seat_slots` value sets the combined capacity for players and NPCs. Each occupant takes the nearest available slot. A sitting interaction with no `seat_slots` value defaults to one slot.
- Nearby interaction prompts show **Sit**, **Hide**, **Dance**, or **Inspect** above the local player's head, with **E** on keyboard layouts or **Interact** on touch layouts. While hidden, the exit prompt and countdown appear above the player's hiding position. The inspection panel displays the interaction's name and details.
- Gameplay messages such as a full bench or blocked action rise above the local player's model in white text with a thick black outline and fade out over two seconds.
- Park artwork uses the supplied animated templates. Stickmen have transparent backgrounds and soft ground shadows. The default standing height is 83 map pixels. An area's `model_scale` multiplies that height and scales other poses with it. Carpark uses `0.8`, for a standing height of about 66 map pixels.
- Each player sees a 3 px white outline around their own stickman and a small rainbow shadow under its feet, including in their private hiding preview.
- Park starts the Profile Meter at 33% and applies the behavior rates for movement, NPC proximity, seating, dancing, and hiding transitions. The proximity radius is 36 map pixels at default model scale. Entering and leaving hiding each apply the −5 rate for one second. Last Man Standing uses a shuffled, one-to-one target cycle among surviving players. Hitman allows multiple killers to share a target.
- The pause menu blocks local movement and interaction while the multiplayer session continues. **Resume** returns to gameplay, **Settings** opens the Volume and Controls tabs, and **Exit** leaves the room. The host leaving the lobby closes it. During a match, the host role passes to another human when the current host leaves. The sole remaining player wins.
- Home Settings and the pause menu share **SFX** and **Music** sliders. Both default to 20%, and the browser saves the player's choices.
- Buttons on Home, Home Settings, and Room play hover and click sounds after the first menu interaction. Menu music continuously shuffles the three tracks and follows the Music slider. It pauses in Park and resumes when the player returns to a menu.
- Playground shuffles and loops its own music through the **Music** slider. Music starts fresh on each visit, continues during the pause menu, and stops when the player leaves Playground. Spectators hear the music of the area they watch.
- Each Park area shuffles and repeats its `sounds` clips while you are there. Ambience plays at 15% volume and follows the SFX slider when it is set lower. It pauses for the penalized player until their NPC penalty expires. When NPCs react to a kill, it pauses for everyone in that area until the NPCs begin returning. In Fireworks, the launch and burst frames follow each recording's explosion cues.
- When the winner appears, one random track from `musics/in_game/victory` plays once at the player's **Music** volume. The track can finish on Home before menu music resumes.

### Basketball Shooting

- At the basketball stall in Playground, press **E** or tap **Interact** to open the basketball dialog. Hold the ball with the left mouse button, flick toward the hoop, and release. The direction and speed of the flick set the shot's angle and power.
- The white dialog uses a 93.6-pixel backboard, a 51.7-pixel rim, and a close **×** in the top-right corner.
- A clean basket scores 2 points. A basket after touching the rim scores 1 point. Both scoring shots trigger a quick confetti burst above the rim and play `good_shot.mp3`. A miss scores 0 and plays `bad_shot.mp3`. Both clips follow the player's **SFX** setting.
- Each opening starts a new run. The stall starts with **Nobody: 0** and records the player's name and score when they set a new best in the current match. Other players see that record when they open the same stall.
- Players remain exposed to their hunters while shooting. A kill, stun, Poisoned Blowgun hit, or Smoke exposure closes the dialog and ends the run. Saved records carry over to later runs in the same match.

### Firing Range

- At the Playground firing range, press **E** or tap **Interact**. Left-click to stop the line moving left and right. The up–down line appears after the first lock. Left-click again to lock the intersection. Both lines sweep across the center 75% of the popup's width.
- One second after the second lock, a trace and a small smoke puff mark the hit. The **N points** result blinks for two seconds before the next attempt.
- Each opening gives the player five shots. From the bullseye outward, the six scoring areas award **25**, **15**, **12**, **10**, **8**, and **5** points. Shots outside the target score zero.
- After the fifth shot's result, the final score blinks over the center of the target until the popup closes. **Interact to play again** appears above the target.
- `line_stop.mp3` plays on each aim lock, `gun_shot.mp3` plays with the shot trace, and `finish.mp3` plays when the final score appears. These clips follow the player's **SFX** setting.
- The match record starts at **Nobody: 0**. When a player beats it, the stall shows their name and score to anyone who opens the Firing Range.

### Park NPCs

- Each blue marker holds a group of up to three crowd NPCs when the session starts. The server shares NPC positions and activities with everyone in the same area.
- Each area's `walking_npcs` value sets how many walkers can be active at once, including any walkers who stop to sit or dance. An omitted value or `0` means that only the blue-marker crowds spawn.
- Walkers enter from the left or right side of the playable area at a random depth. They disappear at the opposite edge. After 5–10 seconds, the replacement enters from the side where the previous walker exited.
- Each new walker has a 30% chance to head for an available seat or music interaction along its route. A walker that finds a free seat on arrival sits for 10–90 seconds. A walker that reaches a music interaction dances for 5–60 seconds. Both continue toward their exit edge afterward. Players and NPCs share the same seat limits.
- Every 10 seconds, each area with an available food store has a 10% chance to send one randomly selected walking, talking, or phone-surfing NPC to the store. The NPC walks there, plays the eating animation once, and walks back to resume its prior activity. If a player starts eating there before the NPC arrives, the NPC heads back without eating.

- One second after a victim finishes their death animation, the living NPCs in that area turn toward the kill location and each play a random scream clip once. They then turn toward the nearest exit and sprint away. Five seconds after the last NPC flees, NPCs begin walking back from random sides at staggered times. Walkers resume their routes and crowd members walk back to their group. A crowd member uses their phone until a conversation partner arrives. Another death during the same evacuation shares the ongoing reaction.

### Implemented Park combat

- When a living player shares an area with someone assigned to kill them, a faint red pulse fills the screen edges. Each pulse plays a private heartbeat through the SFX setting. The pulse and sound speed up as the hunter approaches. In Hitman, the nearest hunter in the area sets the pace.
- Equip **Poisoned Blowgun** from the inventory bar and click a visible model within 85% of the current area's width. The shooter turns toward the target, plays `blowgun.gif`, and fires a visible trace. A shot arriving from the side the target faces plays `face_hit.gif`. Rear hits and shots aligned vertically play `head_hit.gif`. Both reactions use the model's facing at impact and show a brief spark. The model blinks red and moves at half speed for three seconds. A poisoned player's screen edges blink red in sync with their model. Reduced motion uses a steady red edge and tint.
- When poison expires, NPCs die and give the shooter the NPC penalty. The player's assigned target at the time of the shot also dies. Other players recover and see orange **Not the Target** text with a black outline float above their model. The shooter can see the message when the model is visible in their area.
- An accepted Blowgun shot plays `used.mp3` in its area. The hit player hears `damage.mp3` on each poison flash and `death.mp3` if the poison kills them. `not_target.mp3` plays for the players who see the floating message. These clips use the SFX setting.
- Equip **Smoke** and click to deploy a 200 × 200 map-pixel cloud with the bottom of its animation aligned to your feet at deployment. It lasts 10 seconds from use. The first clip plays once at 20 ms per frame, the second loops at double speed until seven seconds have elapsed, and the third starts at seven seconds and holds its final frame until the smoke clears. Other players' views fade into haze on entry and clear when they leave. Inside the cloud, their views gradually clear across its final three seconds. Re-entering uses the original cloud deadline. The player who deployed the cloud keeps their normal view.
- Equip **Tear Gas** and use it to deploy a 170 × 170 map-pixel green cloud at your feet. It follows Smoke's 10-second animation sequence. The user can see through their own cloud and is immune to its damage. Other players die after three continuous seconds inside. Leaving resets exposure. Gas Mask preserves vision inside the cloud while the exposure timer runs. Only assigned-target kills count toward the user's kills and score. In Last Man Standing, an accidental victim respawns three seconds after death and keeps their place in the target cycle.
- Equip **Flashbang** and use it to play a 30 × 30 map-pixel animation at your feet. It blinds other players in the same area within 3 m (300 map pixels) for five seconds. The flash fades as the effect wears off, and its starting brightness is stronger at closer distances.
- Equip **Rock** and click a visible player or NPC within 100 map pixels. The thrower faces the target and plays `throw.gif` as a 30 × 30 map-pixel `rock_used.gif` travels to the target. On impact the target plays `stun.gif` and cannot move for three seconds.
- Deploying **Smoke** or throwing **Rock** plays the item's `used.mp3` for everyone in the area. Rock also plays `hit.mp3` there when it hits a player or NPC. Smoke's `affected.mp3` loops only for players inside another player's smoke and stops when they leave or the cloud expires. These clips follow the **SFX** setting.
- Normal **Butterfly Knife** attacks and stabs after a teleport play `used.mp3`. **Flashbang** plays its use clip on deployment, **Pistol** at the muzzle flash, and **Throwing Spear** when it hits. Everyone in the same area hears these clips.
- Only the **Tear Gas** user hears its deployment clip. Affected players hear their own `affected.mp3` loop while inside the cloud. It stops on exit, death, or cloud expiry. These clips follow the **SFX** setting.
- Active and passive item skills start each match with a five-second cooldown. After a skill triggers, its own cooldown begins. A green outline retracts counterclockwise while a skill recharges, and normal attacks remain available. Successful item use starts the separate cooldown in `data/inventory.json`. Poisoned Blowgun, Pistol, Throwing Spear, Smoke, Tear Gas, Flashbang, and Rock recharge in 45, 60, 45, 45, 50, 30, and 10 seconds, respectively. Their slots clear clockwise. Extra Ammo can reduce a ranged weapon's cooldown to three seconds.
- Hold **G** on desktop or the **Attack** button on mobile for 0.7 seconds to arm the equipped item's active skill. The green outline fills while you hold. Hold the same control again to disarm it. The outline drains counterclockwise, and disarming leaves the skill ready to arm again. Releasing early cancels the hold. Passive skills trigger automatically when their conditions are met.
- Ordinary **Butterfly Knife** stabs reach 12 map pixels and need two landed hits from the same attacker to kill. The target plays `face_hit.gif` when stabbed from the front and `head_hit.gif` when stabbed from behind. The reaction plays before the death animation on a finishing stab. A player stun takes one punch. Once armed, click or tap any visible, living NPC or other player in the same area to teleport to them and strike. The skill reaches 10 m, equal to 1,000 map pixels under [Map distance](#map-distance). The attacker blinks twice before departure and twice on arrival. The teleport starts a 45-second cooldown.
- **Fist** grants 5% faster walking and sprinting for three seconds after a kill on your assigned target, with a 15-second skill cooldown.
- **Spiked Bat** reaches 15 map pixels and slows walking and sprinting by 3% while equipped. Each swing plays `bat_swing.gif` and `used.mp3`. After an assigned-target kill, the wielder sees a yellow exclamation mark with a blinking red outline above visible hunters in the same area for five seconds. The passive skill recharges in 20 seconds.
- **Pistol** plays `pistol.gif` and fires a trace from the yellow muzzle flash. It kills assigned targets and NPCs on impact. Other viewers in the area see `animation/killed/stab.gif` alongside the victim's death animation.
- **Throwing Spear** uses the throw pose and plays `throwing_spear_used.gif` at 20 ms per frame as it flies toward the target. A hit plays `head_hit.gif` before reducing walking and sprint speed by 80% for 15 seconds.

- On desktop, with **Fist** equipped, hover over a visible, living model within 20 map pixels of the player's ground position to pulse its color to `#910123`. The pulse continues as the model animates while the pointer stays within its pose silhouette. The distance does not change with screen size, camera zoom, or model scale. Reduced motion uses a steady tint. Click the opaque part of the frontmost model to attack.
- In mobile landscape, the center button is **Attack** for melee items and **Stun** for ranged and utility items. The closest eligible model within range gets a 2 px `#FF735C` outline. **Attack** uses the melee item on a killable model or punches a player eligible for a stun. **Stun** punches a player or shows **NPC** over an NPC. Tap the playfield or a model to use ranged and utility items.
- NPCs, assigned targets, and any seated player can be killed. Range for seated models uses the nearest walkable point to their seat. The attacker plays the updated `kill.gif` once at 1.3× speed (about 208ms). The victim plays `death.gif` once at 1.3× speed (about 346ms) in the direction they were facing when hit. The corpse then fades out over two seconds. A lethal attack also takes priority when both players have each other as targets.
- Killing an NPC or assigned target briefly flashes red around the killer's screen edges.
- An NPC penalty disables use of all equipped items until it expires. The room's penalty notice shows the penalized player's current area and updates when they cross into another area.
- NPC and assigned-target kills play a random `kill` sound. A full stun plays a random `pre_stun` sound on impact and a random `full_stun` sound 0.45 seconds later, when the stun begins. A quick stun plays random `pre_stun` and `quick_stun` sounds together on impact. The **SFX** slider controls these sounds, and players and spectators in the same area hear the same selected clips.
- The crowd plays one random `crowd_reaction` clip in its area when the NPCs start reacting, before they flee. Only the penalized player hears the `penalty` clip. It continues across area changes until the penalty expires or the player respawns. Both sounds follow the **SFX** slider.
- Hitman target kills show the white kill rating with the earned points above it, and successful stuns and punches show yellow **Stunned**. These outlined labels rise and fade above the acting player's model over 1.2 seconds and are visible only to that player.
- The combat feed shows assigned-target kills, stuns against an assigned killer, NPC kills, and departures to the room. It keeps the three newest entries per action for up to ten seconds. Player names use their stickman's color.
- In Last Man Standing, an assigned-target kill shows the attacker **Target** and **Killed** on two lines in white with a 5 px black outline. The label rises from the model in 0.5 seconds, holds above it for 2 seconds, and fades over 0.3 seconds.
- Both modes show a private centered **Killed** animation to the victim of an assigned-target kill, with **By PlayerName** beneath it. The view stays black behind it until spectating in Last Man Standing or until the respawn fade begins in Hitman.
- Both modes blur and horizontally smear the victim's view while the centered **Stunned** animation stays sharp during a defensive stun, from the initial punch through the end of the stun lock. In Last Man Standing, unrelated punches show the same cue and view effect for 1.5 seconds. These overlays play three frames once at 100 ms per frame, then hold the last frame. **Killed** begins fading after 3 seconds. **Stunned** begins fading when the blur ends. Both fade over 0.3 seconds. Reduced motion shows the final overlay frame immediately.
- A close-range stun plays `punch.gif` once. It uses the equipped melee item's range, or the 20-map-pixel Fist range with a ranged or utility item. Gomu Gomu extends the reach to 44 map pixels. Stunning an assigned killer plays `pre-stun.gif` once (450 ms) on the victim, followed by three seconds of looping `stun.gif`. In Last Man Standing, targets stay unchanged. In Hitman, the stunned killer receives a different living target when one is available.
- Punching an unrelated player plays punch and pre-stun only, returning both players to idle after 450 ms. Neither player's target assignment changes. Repeat punches cannot extend a stun. An assigned killer can still kill a stunned target.
- Combat interrupts seats, dancing, inspecting, and hiding, releases seats, and blocks movement and interaction until the sequence ends. Attacking from hiding reveals the attacker. Hidden opponents cannot be selected. Room bots participate as players, while crowd and walking NPCs are always lethal targets.
- A killed player immediately stops acting and leaves active targeting. If the match continues, anyone who lost their target to the kill has no target for three seconds. The same delay applies to a Hitman hunter who needs a new target after a defensive stun. The target portrait shows TV static during the search. Last Man Standing assigns the next player in its surviving target cycle. Hitman assigns an eligible living player as soon as one is available after the delay. Receiving a new target resets Profile to 0%. A respawn starts at 33% Profile and 100 stamina.
- Eliminated Last Man Standing players can choose a spectator area from the dropdown or use Left and Right Arrow to move through areas in map order. They can start spectating after their corpse disappears and any **Killed** overlay finishes fading, and see all models visible in the chosen area without player markers.
- Last Man Standing stops combat when one player remains. After pending deaths and **Killed** overlays finish fading, every player sees **Winner:** above the winner's name in large white text with a thick black outline. The announcement stays centered for three seconds. Chill then returns players to Home, and Ranked opens the Elo results.
- Hitman counts its five-second respawn delay from the lethal click, including death and fading. Respawn selects a random area and a position within its green playable boundary; it does not use a side-entry animation.
- Killed crowd NPCs and walkers disappear after their fade. Their replacements join the returning NPCs and reuse the original crowd or walker slots.
- Combat stamina deductions remain pending.

## Change log

- 2026-12-04 — Added shared map loading, Ranked stop votes, and colored City traffic and police combat feed entries.

- 2026-12-04 — Centered the Career rank display, added Elo and rank-change sounds, and removed the Ranked Result heading from the results popup.

- 2026-12-03 — Refined the transparency and outlines on all eight rank animations and restored dark details in the models and props.

- 2026-12-03 — Added transparent animated rank models to Career and still rank backgrounds with floating previews to human room slots.

- 2026-12-03 — Added Ranked and Chill rooms, account Elo, Career rank progress, and private post-match Elo results.

- 2026-12-03 — Added Volume and Controls tabs to Settings and opened City Art Painting with a touch-friendly canvas and shared match gallery.

- 2026-12-02 — Added shared sound cues to City potholes, vehicle deaths, and police busts. Last Man Standing now clears penalties and their sound when the player respawns.

- 2026-12-02 — A police bust in Last Man Standing now triggers the same five-second respawn as a vehicle hit.

- 2026-12-02 — Increased City vehicle widths by another 30% with lane limits and adjusted same-lane spacing. Officers now enter the suspect's area before observing concealment.

- 2026-12-02 — Made City vehicles 30% wider with lane-limited height and extended collisions to cover the tire footprint and bumpers. Added off-screen concealment, Wanted siren lighting, and two-pixel pothole momentum.

- 2026-12-02 — Confined vehicle tires and collision to the revised City lanes. Added Police Station chases, a private Wanted countdown and Busted animation, and a penalty for killing the officer.

- 2026-12-02 — Reduced City vehicle size by 10%, made vehicles fully opaque over models behind them, and aligned collision with each vehicle's horizontal centerline.

- 2026-12-02 — Added forward momentum to pothole stumbles and doubled City vehicle size. Added translucent vehicle overlaps, directional traffic deaths, and uncredited respawns.

- 2026-12-02 — Added feet-based foreground layering, animated City traffic, and sprint-triggered pothole stumbles.

- 2026-12-02 — Applied City’s revised walkable regions and increased foreground overlap opacity to 80%.

- 2026-12-02 — Applied the marked City exits and foreground fade regions. Updated Art and Police Station from their revised templates and guides.

- 2026-12-02 — Enabled City matches with six animated areas, pedestrian crossings, crowds, food stalls, benches, and text placeholders for new interactions.

- 2026-12-02 — Added City sidewalk depth anchors and per-character perspective scaling in the gameplay renderer.

- 2026-11-27 — Added a one-time victory track when the winner appears.

- 2026-11-27 — Added shuffled ambience in all six Park areas, with pauses for local penalties and crowd reactions. Timed the Fireworks animation to its sound cues.

- 2026-11-27 — Added the Smoke deployment and private exposure sounds, and Rock throw and impact sounds.

- 2026-11-27 — Added a distance-based hunter heartbeat and four Poisoned Blowgun sound cues.

- 2026-11-27 — Added the blinking Firing Range final score and replay hint after the fifth shot.

- 2026-11-27 — Made Firing Range aim lines appear in sequence and added a delayed trace, impact smoke, and blinking point feedback.

- 2026-11-27 — Disabled item use during penalties and added the five-shot Playground Firing Range with a shared high score.

- 2026-11-27 — Limited lethal Blowgun hits to NPCs and assigned targets, and added floating feedback when other players recover from poison.

- 2026-11-27 — Added a brief confetti burst above the basketball rim for made shots.

- 2026-11-27 — Added 10-point stamina recovery at food and drink stores. Widened the basketball backboard by 30% and the rim by 10%, and increased shot speed by 50%.

- 2026-11-27 — Redesigned the basketball popup, sped up ball flight, and added automatic closing on combat or utility effects.

- 2026-11-27 — Added Playground basketball with flick controls, rim scoring, and a shared high score.

- 2026-11-27 — Added directional Poisoned Blowgun hit poses and a brief impact spark. Increased player sprint speed by 50%.

- 2026-11-27 — Added live cooldown labels in the Inventory wheel and number keys `1`–`4` to equip the four slots.

- 2026-11-27 — Added a red screen-edge pulse for poisoned players and clockwise cooldown wipes for Rock and Smoke.

- 2026-11-27 — Added a three-second smoke POV fade at the end of the cloud and the Rock throw with a three-second stun.

- 2026-11-26 — Added smoke view fades on entry and exit, shared the cloud deadline with affected players, and set the opening clip to 20 ms per frame.

- 2026-11-26 — Enlarged smoke to 200 × 200 map pixels, doubled animation speed, and moved deployment to the player's position.

- 2026-11-26 — Required the equipped item for attacks, extended the Blowgun range, and added three-stage smoke with owner visibility and a 10-second duration.

- 2026-11-26 — Added the Poisoned Blowgun with ranged targeting, synchronized shot and impact animations, delayed poison deaths, and a clockwise cooldown wipe.

- 2026-11-25 — Added equipping the last hovered inventory item when the right mouse button is released.

- 2026-11-25 — Added four illustrated inventory slots with a yellow equipped-item outline.

- 2026-11-25 — Added the drinks-store animation and the hold-right-click Inventory wheel with item effect tooltips.

- 2026-11-25 — Cleaned the dark patches around the eating sprites' arms and added occasional NPC food-store visits.

- 2026-11-25 — Added the eating animation at food stores, muted the penalty subtitles with grey text, and applied the map's updated interaction names.

- 2026-11-23 — Added the hold-to-view player list dialog with live scores in Hitman and elimination status in Last Man Standing.

- 2026-11-23 — Added shuffled Playground music and shared combat sounds for kills, quick stuns, and full stuns.

- 2026-11-23 — Added the ten-second NPC-kill penalty and three-notice feed, expanded spectator visibility, and applied the Profile cost to all successful nonlethal punches.

- 2026-11-23 — Added Last Man Standing's two-line target kill label and private Killed and Stunned animations with a timed spectator handoff.

- 2026-11-23 — Kept the Profile Meter label on one line, moved combat feedback above the acting player, and shortened nearby prompts to action names.

- 2026-11-22 — Added nearby-model hover tinting, synchronized kills and punches, mode-specific stuns and targeting, death fading, NPC replacement, Hitman respawns within green boundaries, restricted spectating, and the Last Man Standing winner state.

- 2026-11-20 — Documented the gameplay template and guide files, Park's six-area order, the guide legend, and the marked interaction and hiding spots.
- 2026-11-20 — Updated the Food Stalls map key to `food_stalls`.
- 2026-11-20 — Documented Last Man Standing and Hitman objectives, target assignments, spectating, respawns, stuns, scoring, and shared NPC rules.
- 2026-11-20 — Added Profile Meter thresholds, starting value, gain and loss rates, and the reset rule for new target assignments.
- 2026-11-20 — Added the blue NPC spawn marker and the 10-second hiding limit.
- 2026-11-20 — Added the wavy grey line marker for objects that become transparent as player or NPC models pass through.
- 2026-11-20 — Documented keyboard and mouse controls for movement, interactions, combat, and the pause menu.
- 2026-11-20 — Added stamina capacity, recovery, and costs for sprinting, kills, and stuns.
- 2026-11-20 — Added the Last Man Standing stun rule with target assignments retained.
- 2026-11-20 — Added the Tab player list with Hitman scores and greyed-out eliminated players in Last Man Standing.
- 2026-11-20 — Implemented multiplayer Park exploration, including area travel, stamina, hiding, basic interactions, and six unique stickman colors.
- 2026-11-20 — Aligned sitting models with the updated Park guides and enforced each spot's seat capacity.
- 2026-11-20 — Kept seated sprites above the guide line and moved interaction prompts above the player.
- 2026-11-20 — Aligned the seated model's hips with the guide line using each animation frame's contact point.
- 2026-11-20 — Updated the playable boundaries in Food Stalls and Fireworks to match the revised green guide outlines.
- 2026-11-20 — Applied Carpark's model scale and added animated stamina, the pause menu, and saved audio settings.
- 2026-11-20 — Added Fountain bench transparency, looping dance clips, faster seated recovery, and private hiding previews.
- 2026-11-20 — Added synchronized Park crowds, configurable walkers, and timed NPC bench and music interactions.
- 2026-11-20 — Moved walker spawns to the sides of each area, randomized crowd facing, and slowed the talking and phone animations by 20%.
- 2026-11-20 — Made pairs of talkers face each other and required a face-to-face pair in every group of three.
- 2026-11-20 — Raised the walker interaction chance to 30%, set new sitting and dancing times, and verified the three-NPC cap per blue marker.
- 2026-11-20 — Made both outer talkers face inward in groups of three so everyone faces someone.
- 2026-11-20 — Added a private rainbow outline that follows the local player's model.
- 2026-11-20 — Moved the private rainbow marker from the model outline to a soft shadow at its feet.
- 2026-11-20 — Added the animated Profile Meter and private target portraits to the Park HUD.
