"""What players and owners ask the Matchify assistant, by intent.

Grown from Bilal's 56 examples (5 intents) to the topics the proposal lists for the chatbot: booking help, cancellations
and refunds, pricing, finding players, owner support (listings, slots and pricing, payouts), complaints, a human agent,
and explanations of the AI features (reliability, injury risk, rivals). English and Roman Urdu, plus some Urdu script,
because that's how people here type. Real conversations are added on retraining (see training.py).
"""

INTENTS: dict[str, list[str]] = {
    "greeting": [
        "hi", "hello", "hey there", "good morning", "good evening", "assalam o alaikum", "salam", "aoa", "hey",
        "hi there", "yo", "salaam", "hello matchify", "kya haal hai", "السلام علیکم", "ہیلو", "hi bot", "hey assistant",
    ],
    "thanks_bye": [
        "thanks", "thank you", "thanks a lot", "ok thanks", "bye", "goodbye", "see you", "shukriya", "bohat shukriya",
        "jazakallah", "great thanks", "that helped", "perfect thanks", "allah hafiz", "khuda hafiz", "شکریہ", "cool thanks bye",
    ],
    "book_venue": [
        "how do I book a ground", "I want to reserve a court for tomorrow", "can I book a futsal ground this weekend",
        "book cricket ground near me", "I need to reserve a court", "reserve a padel court for me", "how to make a booking",
        "I'd like to make a reservation", "looking to book a ground for Sunday", "get me a slot for basketball",
        "what slots are free tonight", "is any court open right now", "show me available slots", "booking kaise karte hain",
        "mujhe kal ke liye court book karna hai", "futsal ground book karni hai", "slot kaise book karoon", "booking karni hai",
        "کورٹ بک کرنا ہے", "how can I reserve an indoor court", "any free slot at 9 pm",
    ],
    "my_bookings": [
        "show my bookings", "what are my upcoming bookings", "when is my next booking", "do I have a booking today",
        "my reservations", "where is my booking", "is my booking confirmed", "booking status", "check my booking",
        "meri bookings dikhao", "meri booking confirm hui", "mera next match kab hai", "did the owner confirm my booking",
        "is my slot booked", "list my bookings", "booking receipt", "meri booking kahan hai",
    ],
    "cancel_booking": [
        "how do I cancel my booking", "I want to cancel my reservation", "cancel my booking please", "I need to cancel",
        "undo my booking", "please cancel my slot for today", "I can't make it, cancel please", "remove my reservation",
        "what is your cancellation policy", "can I cancel for free", "booking cancel karni hai", "meri booking cancel kar do",
        "cancel kaise karte hain", "main nahi aa sakta cancel karo", "cancel booking number 452", "change my booking time",
        "can I reschedule my booking",
    ],
    "refund_payment": [
        "how to get a refund", "where is my refund", "can I get my money back if I cancel", "refund status",
        "I paid but booking failed", "payment methods", "can I pay by cash", "how do I pay", "pay at the venue",
        "bank transfer kaise karoon", "refund kab milega", "paise wapas kaise milenge", "payment fail ho gayi",
        "I was charged twice", "does wallet refund instantly", "jazzcash se payment", "card payment not working",
    ],
    "pricing": [
        "how much does it cost per hour", "what is the price for a futsal court", "is there a discount for regular players",
        "how much for football ground booking", "what are your rates", "what's the hourly rate", "do you have any offers",
        "pricing for cricket ground", "cost of booking a court for 2 hours", "why is evening more expensive",
        "what is peak pricing", "kitne paise lagte hain", "rate kya hai", "ek ghante ka kitna hai", "sasta ground batao",
        "price kyun zyada hai", "weekend rates",
    ],
    "find_match": [
        "I need players for my match", "looking for teammates", "find me a team to play with", "can I join a public match",
        "need one more player for cricket", "anyone want to join my football match", "looking to join a game this weekend",
        "need 2 more players for basketball", "find a match I can join", "who wants to play padel with me",
        "players chahiye", "match join karna hai", "koi game hai aaj", "team mein jagah hai", "mujhe khelne ke liye log chahiye",
        "open matches near me", "how do I create a match", "fill my booking with players",
    ],
    "wallet": [
        "what is my wallet balance", "how do I top up my wallet", "add money to wallet", "wallet balance",
        "how much money do I have", "wallet kaise use karoon", "wallet mein paise kaise daalun", "balance kitna hai",
        "can I withdraw from wallet", "wallet transactions", "where did my wallet money go",
    ],
    "reliability": [
        "what is my reliability score", "why is my score low", "how is reliability calculated", "how do I improve my score",
        "why can't I pay cash", "reliability score kya hai", "mera score kam kyun hai", "score kaise barhega",
        "what happens if I don't show up", "no show penalty", "why was I marked absent", "what does reliability mean",
    ],
    "injury_risk": [
        "am I playing too much", "what is injury risk", "why did I get a rest warning", "injury risk warning",
        "should I take a rest day", "is it safe to play every day", "zyada khelne se injury", "rest day warning kyun aaya",
        "what does the wellness tip mean", "how many sessions per week is safe", "fatigue warning",
    ],
    "tournaments": [
        "how do I join a tournament", "upcoming tournaments", "register my team for a tournament", "how do leagues work",
        "tournament schedule", "who won the tournament", "tournament mein kaise hissa lein", "league table",
        "how does knockout work", "can I host a tournament", "tournament fixtures",
    ],
    "teams": [
        "how do I create a team", "invite players to my team", "join a team", "leave my team", "how do I become captain",
        "team kaise banayein", "team mein kaise shamil hon", "remove a player from my team", "my team members",
        "team request", "accept team invitation",
    ],
    "rivals": [
        "who are my rivals", "rematch", "challenge a team", "send a rematch challenge", "rival team", "head to head record",
        "rivalry leaderboard", "how does rival detection work", "dobara match khelna hai", "rematch kaise bhejun",
        "accept a challenge", "top rivals",
    ],
    "recommend_venue": [
        "suggest a ground", "best futsal near me", "recommend a court", "which ground should I book", "good padel courts nearby",
        "koi acha ground batao", "nearest cricket ground", "top rated venues", "where should I play tonight",
        "suggest a place to play", "best indoor court in Islamabad", "ground recommend karo",
    ],
    "owner_add_facility": [
        "how do I list my ground", "add my facility", "register my sports complex", "list my venue on matchify",
        "why is my facility pending", "facility approval", "add a court", "apna ground kaise list karoon",
        "my facility was rejected", "edit my facility details", "how long does approval take", "upload photos of my ground",
    ],
    "owner_slots": [
        "how do I create slots", "add time slots", "generate slots for the week", "set my prices", "set peak hour pricing",
        "how do pricing rules work", "block a slot", "change slot price", "slots kaise banayein", "weekend ka rate set karna hai",
        "auto confirm bookings", "booking rules", "free cancellation window",
    ],
    "owner_payouts": [
        "how do I withdraw my earnings", "when do I get paid", "payout", "how do owners get money", "withdraw from wallet to bank",
        "my earnings", "revenue report", "paise kab milenge owner ko", "earnings kaise nikaloon", "download my revenue report",
        "how do refunds affect my earnings",
    ],
    "owner_staff": [
        "add staff", "give my receptionist access", "front desk account", "how do I add an employee", "remove a staff member",
        "staff ko access kaise dein", "can staff see my revenue", "staff invitation link expired",
    ],
    "complaint": [
        "I want to complain", "the ground was closed when I arrived", "the owner was rude", "the court was in bad condition",
        "a player was abusive", "I was charged wrongly", "report a problem", "something went wrong with my booking",
        "shikayat karni hai", "ground band tha", "owner ne booking cancel kar di bina wajah",
        "the lights were not working", "facility was dirty", "my payment was deducted but booking failed",
        "I have a problem with my account", "someone hacked my account", "money was taken twice",
    ],
    "human_agent": [
        "talk to a human", "I want to speak to support", "connect me to an agent", "customer service", "real person please",
        "contact support", "help desk", "kisi insaan se baat karni hai", "support se baat karao", "call me", "email support",
        "your phone number",
    ],
    "account_help": [
        "I forgot my password", "reset my password", "change my email", "update my profile", "how do I change my phone number",
        "delete my account", "log out of all devices", "password bhool gaya", "account band karna hai", "change my name",
        "my account is suspended", "verify my email", "how do I create an account", "sign up", "how can I manage my account",
    ],
    # ---- added with the chatbot's second version (platform, sports, AI features, owner analytics, support types)
    "platform_info": [
        "what is matchify", "what does matchify do", "what services does matchify offer", "how does the platform work",
        "who can use matchify", "tell me about matchify", "what can I do on this app", "is matchify only for futsal",
        "matchify kya hai", "matchify kya karta hai", "yeh app kis liye hai", "matchify kaise kaam karta hai",
        "میچیفائی کیا ہے", "what features does matchify have", "which cities is matchify in", "explain this platform",
    ],
    "sports_info": [
        "what are the rules of futsal", "how many players in a football team", "what is padel", "how does cricket scoring work",
        "what equipment do I need for basketball", "difference between futsal and football", "how long is a futsal match",
        "explain basketball scoring", "what is offside", "how many overs in a t20", "singles vs doubles in padel",
        "how can beginners improve at football", "badminton scoring rules", "what size ball is used in futsal",
        "futsal ke rules kya hain", "cricket team mein kitne players hote hain", "padel kya hota hai", "basketball kaise khelte hain",
        "فٹسال کے قوانین کیا ہیں", "what is lbw in cricket", "how is a padel court different from tennis",
        "tips to get better at cricket batting", "what position should a beginner play in futsal",
    ],
    "ai_features": [
        "explain matchify's ai features", "what is player matching", "how does smart matching work", "what is no-show prediction",
        "how do recommendations work", "how does ground recommendation work", "what are demand forecasts", "what is a match quality score",
        "how are slots suggested to me", "how does matchify use ai", "what are smart notifications", "what is dynamic booking suggestion",
        "ai features kya hain", "player matching kaise hoti hai", "demand forecast kya hai", "اے آئی فیچرز کیا ہیں",
    ],
    "booking_cancelled": [
        "why was my booking cancelled", "why did my booking get rejected", "who cancelled my booking", "my booking was declined why",
        "why did my booking fail", "why is my booking expired", "owner cancelled my booking why", "my reservation was cancelled",
        "meri booking cancel kyun hui", "booking reject kyun hui", "kis ne meri booking cancel ki", "میری بکنگ کیوں منسوخ ہوئی",
        "why did the facility decline my request", "booking cancelled without reason",
    ],
    "payment_history": [
        "show my payment history", "my payments", "do I have any pending payments", "how much have I paid this month",
        "list my transactions", "payment history", "what do I owe", "unpaid bookings", "my last payment",
        "meri payments dikhao", "pending payment hai kya", "میری ادائیگیاں", "receipt of my last payment",
    ],
    "match_invites": [
        "have I received any match invitations", "my match invites", "any invitations for me", "who invited me to a match",
        "did anyone invite me", "show my invitations", "accept a match invitation", "pending invites",
        "mujhe koi invite aaya hai", "match ki dawat", "invitation kahan hai", "دعوت نامے",
    ],
    "owner_analytics": [
        "show my booking analytics", "how many bookings did my facility get this month", "my occupancy rate",
        "which hours are busiest at my ground", "analytics", "booking stats for my courts", "download monthly report",
        "how is my facility doing", "revenue report for last month", "meri facility ki analytics", "kitni bookings aayi is mahine",
        "busiest day at my facility",
    ],
    "report_user": [
        "I want to report a player", "report a ground owner", "report this facility", "report another player",
        "a player was abusive, I want to report him", "report a team for cheating", "how do I report someone",
        "player ki shikayat karni hai", "owner ko report karna hai", "block this user", "report a fake account",
        "I want to report the facility",
    ],
    "technical_issue": [
        "the app is not working", "the website is not loading", "I cannot book a ground", "the map is blank",
        "I get an error when I pay", "the page keeps crashing", "the button does nothing", "app is very slow",
        "can't log in, it shows an error", "the booking page is stuck", "app nahi chal raha", "website kaam nahi kar rahi",
        "error aa raha hai", "ایپ کام نہیں کر رہی",
    ],
}

# Short demo replies are written by the backend, which has the user's live data; these are for the LLM fallback only.
SCOPE_TOPICS = [
    "booking courts and grounds",
    "cancellations, refunds and payments (wallet, bank transfer, cash at the venue)",
    "finding players, matches, teams, tournaments and rivals",
    "reliability scores, no-shows, injury-risk rest tips",
    "facility owners: listings, slots, peak pricing, staff, payouts and reports",
]

# More hand-written phrasings (kept separate so they're easy to review).
MORE: dict[str, list[str]] = {
    "thanks_bye": [
        "thx", "ty", "thanks bro", "ok bye", "that's all", "nothing else thanks", "ok shukriya bhai", "done thanks",
        "thank u", "thanks for the help", "appreciate it", "got it thanks", "bye bye", "see you later", "talk later", "good night",
        "ok got it", "that is all i needed", "no more questions", "theek hai shukriya", "acha theek hai", "chalo bye", "mehrbani",
    ],
    "owner_analytics": [
        "how many bookings this week at my ground", "occupancy of my courts", "busiest hours report", "my facility stats",
        "how full were my slots last month", "which court gets the most bookings", "owner dashboard numbers", "show my facility performance",
        "is my ground getting more bookings", "meri ground pe kitni bookings hui", "facility ka report dikhao", "peak hours at my facility",
    ],
    "match_invites": [
        "did I get invited", "invitation to play", "someone invited me to play", "decline an invitation", "my invitations",
        "match invitation received", "invite aaya hai kya", "kisi ne bulaya hai match ke liye", "show invites", "open invitations",
    ],
    "report_user": [
        "report this player", "report user", "flag this account", "I want to report the owner", "this player is a scammer",
        "report someone for bad behaviour", "is player ko report karo", "facility ko report karna hai", "report a fake facility",
    ],
    "booking_cancelled": [
        "my booking was cancelled by the owner", "why was my request rejected", "the owner rejected my booking",
        "why did my booking disappear", "reason for cancellation", "booking cancel ho gayi kyun", "meri request reject kyun hui",
        "who rejected my booking", "my slot got cancelled",
    ],
    "owner_staff": [
        "add a receptionist", "staff account", "invite staff member", "front desk staff access", "employee login",
        "remove staff access", "staff add karna hai", "receptionist ko access do", "what can my staff do",
    ],
    "wallet": [
        "wallet", "my wallet", "check wallet", "wallet mein kitne paise hain", "load money into wallet", "wallet top up failed",
    ],
    "sports_info": [
        "what is a penalty in futsal", "what is a no ball", "what is a wide in cricket", "how does a padel serve work",
        "what is a free throw", "what is a hat trick", "football ke rules", "cricket ke rules batao", "how big is a futsal goal",
        "what does a goalkeeper do",
    ],
    "book_venue": [
        "I want to play futsal tonight where can I book", "book a court at 8pm", "need a ground for 6 people tomorrow evening",
        "how do I pay and book a slot", "can I book for next friday", "i want to book badminton court", "reserve tennis court tomorrow morning",
        "any court free at 10", "kal raat 9 baje ground chahiye", "aaj shaam ko court mil sakta hai", "book squash court",
        "how far ahead can I book", "book the same slot every week", "new booking", "make a reservation", "I want to book",
        "help me book a court", "booking process", "how does booking work", "court chahiye", "ground book karwa do",
    ],
    "my_bookings": [
        "what time is my game", "which court did I book", "show my reservation details", "did my payment go through for my booking",
        "my booking says pending", "why is my booking pending", "upcoming games", "booking history", "past bookings", "mera slot kab hai",
        "meri reservation kya hai",
    ],
    "cancel_booking": [
        "how late can I cancel", "will I lose money if I cancel", "cancel tonight's game", "I won't come cancel it",
        "is there a cancellation fee", "booking cancel karne pe paise katenge", "mujhe cancel karna hai", "cancel my futsal booking",
    ],
    "refund_payment": [
        "money not received back", "refund to wallet or bank", "how long does a refund take", "paid by bank transfer but still pending",
        "payment pending", "how to pay online", "which payment methods do you accept", "easypaisa payment", "wallet se pay kaise karoon",
        "mera refund nahi aaya", "money deducted but no booking", "when will I get my refund", "refund not received",
        "how do refunds work", "i want my money back", "paisay wapas chahiye", "payment stuck", "my payment did not go through",
    ],
    "find_match": [
        "join a cricket match tonight", "looking for a padel partner", "need a goalkeeper", "find people to play futsal with",
        "public matches today", "any game I can join this evening", "short of players", "need players for tomorrow",
        "aaj koi match hai join karne ke liye", "futsal ke liye players chahiye", "my team needs 3 more",
    ],
    "wallet": ["top up", "recharge wallet", "wallet low balance", "add 2000 to wallet", "wallet history", "how does the wallet work", "wallet recharge kaise"],
    "reliability": [
        "my reliability dropped", "why does it say unreliable", "how many no shows allowed", "how to get my score back up",
        "what is a good reliability score", "I was marked no show by mistake", "reliability 40 se kam kyun",
    ],
    "injury_risk": [
        "too many games this week", "is 3 games a day too much", "rest warning", "health tip after booking",
        "why does it say consider a rest day", "overtraining", "back to back games safe", "main roz khelta hoon theek hai",
    ],
    "tournaments": ["sign up for a league", "tournament entry", "when does the tournament start", "tournament results", "points table", "knockout bracket", "league fixtures kab hain"],
    "teams": [
        "create my squad", "add friends to my team", "team captain", "my team", "delete my team", "rename my team", "team invite nahi aaya",
        "make a new team", "start a team", "who is in my team", "make someone captain of my team", "transfer captaincy",
        "team ka captain kaise banoon", "apni team banani hai", "team members add karne hain", "team logo", "team page",
    ],
    "rivals": ["play them again", "challenge my rival", "who beat us", "rival", "rivalry", "our record against them", "rematch challenge aaya hai"],
    "recommend_venue": [
        "where is a good place to play cricket", "any nice padel court nearby", "recommend something close to F-7",
        "best rated ground in Rawalpindi", "suggest a cheap futsal ground", "which venue do people like", "new grounds near me",
        "mere qareeb koi ground", "acha court suggest karo",
    ],
    "owner_add_facility": [
        "I own a ground how do I join", "become a facility owner", "my listing is not showing", "my ground is not visible to players",
        "set my facility location on map", "change my facility address", "apni facility add karni hai",
    ],
    "owner_slots": [
        "how to make weekly slots", "change price for evening", "make slots for next month", "my slots are not showing",
        "how do I close my court for a day", "apply pricing rules", "require advance payment", "slot ka rate kaise badlun",
        "edit my slots", "delete a slot", "set opening hours for my court", "close my ground on eid", "slot timing change karni hai",
        "how do I set a different price for weekends", "manage my slots",
    ],
    "owner_payouts": [
        "how much did I earn this month", "transfer money to my bank", "payout pending", "earnings report", "cash out", "monthly revenue",
        "paisa bank mein kaise aayega", "when will my payout arrive", "payout status", "my payout is late", "payout schedule for owners",
        "where is my payout", "owner earnings withdrawal", "how do I get paid as an owner", "send my earnings to my account",
        "meri earnings kab aayengi", "payout kab hoga", "owner payment kab milti hai",
    ],
    "owner_staff": ["receptionist login", "employee account", "staff cannot log in", "how many staff can I add", "staff permissions", "manager access"],
    "complaint": [
        "the venue cancelled on me", "bad experience at the ground", "unsafe court", "they asked for extra money",
        "the court was double booked", "player did not pay his share", "bura tajurba hua",
        "ground walon ne extra paise maange", "I am not happy with the service", "I want to file a complaint",
        "the staff behaved badly", "the facility did not match the photos", "I had a terrible experience", "make a complaint about my booking",
        "the ground was flooded and they still charged me", "mujhe complaint darj karni hai", "bohat bura experience tha",
        "service bohat kharab thi", "complain about the venue", "my booking went wrong and nobody helped",
    ],
    "human_agent": [
        "agent please", "live chat with support", "I need a human", "speak to someone", "support team", "insaan se baat", "escalate this",
        "customer support", "customer care", "contact number", "support phone number", "can a person help me", "transfer me to a human",
        "kisi bande se baat karao", "support wale se baat karni hai", "is there a helpline",
    ],
    "pricing": [
        "is it cheaper in the morning", "off peak prices", "price of padel court", "how much is badminton per hour",
        "cricket net price", "student discount", "group discount", "is the price per person or per court", "night rate",
        "evening rate kitna hai", "sab se sasta court", "why are prices higher at night", "why is the price different on weekends",
        "morning rates are lower?", "cheapest time to play", "how is the price calculated", "kis waqt sasta hota hai",
        "sasta slot kab milta hai", "peak hours price", "price list",
    ],
    "ai_features": [
        "what does the ai do", "is there ai in this app", "smart suggestions", "how do you suggest slots", "why was this slot suggested",
        "how are players matched", "what is the matching score", "how does the app predict no shows", "booking suggestion kya hai",
        "ai kaise kaam karti hai", "artificial intelligence features", "what is the demand heatmap",
    ],
    "platform_info": [
        "what is this app", "what is this website", "about matchify", "what is matchify for", "is matchify free",
        "how do I use matchify", "matchify ke bare mein batao", "yeh kya app hai", "what sports does matchify support",
        "who made matchify",
    ],
    "technical_issue": [
        "page not loading", "app crashed", "it keeps showing an error", "nothing happens when I click book", "the site is down",
        "screen is blank", "bug in the app", "the app froze", "notifications not working", "ایپ نہیں چل رہی", "app hang ho gayi",
        "page khul nahi raha", "something is broken on the site",
    ],
    "payment_history": [
        "show my transactions", "transaction history", "past payments", "what did I pay last time", "payments I made",
        "how much did I spend", "my spending", "pichli payments", "maine kitne paise diye", "payment record",
    ],
    "greeting": [
        "hello there", "hiya", "morning", "salam bhai", "assalamualaikum", "helo", "hey matchify bot", "hello anyone there",
        "good afternoon", "hello bot", "hey there matchify", "hi matchify", "salam matchify", "hello assistant"],
    "account_help": [
        "can't log in", "login problem", "change password", "update my profile picture", "how do I log out", "edit my phone number",
        "login nahi ho raha", "account settings", "change my phone number", "forgot password", "update my email address",
        "mera account", "password change karna hai", "profile edit", "how do I delete my profile",
    ],
}

# Templates cover every sport and many time phrases, so no sport is "unknown" (Bilal's test: "futsal" was misrouted).
SPORTS = ["futsal", "football", "cricket", "padel", "badminton", "tennis", "squash", "basketball", "volleyball", "table tennis"]
WHEN = ["tonight", "tomorrow", "this weekend", "at 8pm", "on friday", "kal", "aaj raat", "sunday morning"]
TEMPLATES: dict[str, list[str]] = {
    "book_venue": ["book a {sport} court {when}", "I want to reserve a {sport} ground {when}", "{sport} slot available {when}?", "{sport} court book karna hai {when}"],
    "pricing": ["how much is a {sport} court", "{sport} price per hour", "{sport} ka rate kya hai", "cost of {sport} {when}"],
    "find_match": ["need players for {sport} {when}", "join a {sport} match {when}", "{sport} ke liye players chahiye", "anyone up for {sport} {when}"],
    "recommend_venue": ["best {sport} ground near me", "suggest a {sport} court", "good {sport} venue nearby", "{sport} ke liye acha ground batao"],
    "cancel_booking": ["cancel my {sport} booking {when}", "I can't come to {sport} {when}, cancel it"],
    "sports_info": ["what are the rules of {sport}", "how many players in {sport}", "{sport} ke rules kya hain", "what equipment do I need for {sport}"],
}


def expanded() -> dict[str, list[str]]:
    import itertools

    out = {k: list(v) + MORE.get(k, []) for k, v in INTENTS.items()}
    for intent, patterns in TEMPLATES.items():
        combos = itertools.product(patterns, SPORTS, WHEN)
        # Every pattern/sport pair, with a time phrase rotating through, so templates don't drown the hand-written ones.
        seen = set()
        for i, (p, s, w) in enumerate(combos):
            if (p, s) in seen or i % len(WHEN) != SPORTS.index(s) % len(WHEN):
                continue
            seen.add((p, s))
            out[intent].append(p.format(sport=s, when=w))
    return out
