// Each line finishes "Who's most likely to…". The host can edit these on their phone.
// The 20 that play by default, in this order. A leading * marks a cheeky one.
const PICKS = `fall asleep before the film ends
eat the last roast potato without asking
send a message to the wrong group chat
fix everyone's phone and Wi-Fi before dinner
book a flight tonight and leave tomorrow
tell a story we've all heard ten times
cheat at a board game
say "five minutes away" before leaving the house
hide in the bathroom for five minutes of peace
get invited to a stranger's wedding on holiday
win a game show and forget to tell anyone
sneak the children extra chocolate and deny it
start dancing before the music is even on
choose an early night over a party
build a robot to do their chores
give the best advice in the family
*pretend to love a present they hate
*blame a fart on someone else
*flirt their way to a free flight upgrade
get the whole family together for no reason at all`.split("\n");
// Spares, unticked until the host picks them.
const FAMILY = `eat five burgers in one sitting
burn the Christmas dinner
cry at a Christmas advert
still have their decorations up in February
buy all their presents on Christmas Eve
lose the TV remote while holding it
start a family argument over a board game
forget why they walked into a room
get lost while using a sat nav
survive the longest on a desert island
win a dance-off
sing karaoke without being asked
become famous by accident
win the lottery and lose the ticket
adopt ten animals
reply to a message three weeks later
talk through an entire film
take 200 photos and send none of them
sneak downstairs for a midnight snack
wear Christmas pyjamas all day
laugh at their own joke before finishing it
go to the shop for milk and come back with everything except milk
be secretly brilliant at Strictly
have 47 tabs open on their phone
say "I'm not hungry" and then eat your chips`.split("\n");
const CHEEKY = `re-gift something they got from someone in this room
check out their own reflection in a shop window
get told off by a stranger
have a secret snack drawer and deny it
get kicked out of a wedding for their dancing
stalk an ex online and accidentally like a photo from 2014
be the first one tipsy on Christmas Day
flirt their way out of a parking ticket
have the most embarrassing search history
wake up on New Year's Day with no idea where their shoes are
fake a phone call to escape a conversation
gossip about someone and then see them standing there
get caught skinny-dipping on holiday`.split("\n");
