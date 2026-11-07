"""Examples for the contact-detail scan: text that must be refused and text that must pass.

POSITIVE: (text, the kind that should be found). NEGATIVE: text with no contact detail in it.
Run  python -m tests.contact_corpus  from apps/api for the counts and every miss.

The negatives are the hard part: honest profile text full of numbers (years, salaries, dates,
postal boxes, versions) and of words that look like addresses (ASP.NET, Node.js, "at Safaricom").
"""

from app.services.contact_scan import find_contact_details

POSITIVE: list[tuple[str, str]] = [
    # --- Kenyan phone numbers in every common form ---
    ("Call me on 0712345678", "phone"),
    ("0712 345 678", "phone"),
    ("0712-345-678", "phone"),
    ("0712.345.678", "phone"),
    ("My number is +254712345678", "phone"),
    ("+254 712 345 678", "phone"),
    ("+254-712-345-678", "phone"),
    ("254712345678", "phone"),
    ("254 712 345 678", "phone"),
    ("+254 (0) 712 345 678", "phone"),
    ("(+254) 712345678", "phone"),
    ("0112 345 678", "phone"),
    ("01 12 34 56 78", "phone"),
    ("07 12 34 56 78", "phone"),
    ("0 7 1 2 3 4 5 6 7 8", "phone"),
    ("0722-000-111 anytime", "phone"),
    ("tel:0733123456", "phone"),
    ("Reach me at 0700 111 222 after 5pm", "phone"),
    ("Mobile 0110 123 456", "phone"),
    ("020 2345678", "phone"),
    ("712 345 678", "phone"),
    ("00254712345678", "phone"),
    ("whatsapp 254712345678", "phone"),
    ("０７１２３４５６７８", "phone"),  # full-width digits
    ("0️⃣7️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣", "phone"),  # keycap emoji
    ("+1 415 555 2671", "phone"),  # not Kenyan, but still a number to call
    ("+44 7911 123456", "phone"),
    ("0712​345​678", "phone"),  # zero-width spaces between the digits
    # --- numbers in words, with letters swapped in, or mixed ---
    ("zero seven one two three four five six seven eight", "phone"),
    ("zero-seven-one-two-three-four-five-six-seven-eight", "phone"),
    ("Zero Seven Two Two one one one two two two", "phone"),
    ("oh seven one two three four five six seven eight", "phone"),
    ("plus two five four seven one two three four five six seven eight", "phone"),
    ("sifuri saba moja mbili tatu nne tano sita saba nane", "phone"),
    ("zerosevenonetwothreefourfivesixseveneight", "phone"),
    ("0712 three four five six seven eight", "phone"),
    ("O712 345 678", "phone"),
    ("Zero7 12 345678", "phone"),
    ("07l2345678", "phone"),
    ("O7I2-3S5-678", "phone"),
    ("zero seven double one two three four five six seven", "phone"),
    # --- email ---
    ("jane.doe@gmail.com", "email"),
    ("Email: jane@company.co.ke", "email"),
    ("jane at gmail dot com", "email"),
    ("jane AT gmail DOT com", "email"),
    ("jane.doe (at) gmail (dot) com", "email"),
    ("jane [at] yahoo [dot] com", "email"),
    ("jane{at}outlook{dot}com", "email"),
    ("jane @ gmail . com", "email"),
    ("jane dot doe at gmail dot com", "email"),
    ("jane_doe254 at gmail.com", "email"),
    ("write to me: jane at gmail", "email"),
    ("jdoe(at)hotmail.com", "email"),
    ("jane@gmail", "email"),
    ("contact peter at mycompany dot co dot ke", "email"),
    # --- social media handles ---
    ("WhatsApp: john_doe", "handle"),
    ("IG: johndoe254", "handle"),
    ("ig - johndoe", "handle"),
    ("Instagram @john.doe", "handle"),
    ("telegram @johnd", "handle"),
    ("Telegram: johndoe", "handle"),
    ("find me on insta @jane_k", "handle"),
    ("snapchat: jane_k99", "handle"),
    ("my tiktok is janek", "handle"),
    ("fb: john.doe.12", "handle"),
    ("@janedoe254", "handle"),
    ("Contact: @johndoe", "handle"),
    # --- links ---
    ("https://linkedin.com/in/jane-doe", "link"),
    ("http://janedoe.com", "link"),
    ("www.janedoe.com", "link"),
    ("see my site janedoe.co.ke", "link"),
    ("github.com/janedoe", "link"),
    ("wa.me/254712345678", "link"),
    ("t.me/janedoe", "link"),
    ("bit.ly/3xyz", "link"),
    ("portfolio: janedoe.dev", "link"),
    ("www dot janedoe dot com", "link"),
    ("janedoe dot com", "link"),
    ("instagram.com/janedoe", "link"),
    # --- known misses: kept here on purpose so the count stays honest ---
    ("seven one two, three four five, six seven eight, with a zero in front", "phone"),
    ("call me on zero seven twelve three forty five six seventy eight", "phone"),
    ("j a n e @ g m a i l . c o m", "email"),
    # --- more than one kind together ---
    ("Phone 0712345678, email jane@gmail.com", "phone"),
    ("Hire me! jane at gmail dot com or 0712 345 678", "email"),
]

NEGATIVE: list[str] = [
    # --- years, dates and periods ---
    "2019 - 2023",
    "Worked there from 2015 to 2019",
    "January 2020 to present",
    "From 03/2019 to 11/2021",
    "Graduated on 12/05/2018",
    "Started 07-12-2020 and left 03-05-2021",
    "Started 07.12.2020, finished 03.05.2021",
    "Joined in 2018, promoted in 2020 and 2022",
    "KCSE 2014, mean grade B+",
    "Class of 2010 2011 2012",
    "Intake 2021/2022",
    "Date of birth 12/03/1995",
    "Born 1995-03-12",
    "Ref no. 2021 0712 report filed",
    # --- salary and money ---
    "Expected salary KES 150,000 per month",
    "Earning Ksh 85 000 and looking for 120 000",
    "Salary range 100 000 - 120 000",
    "Managed a budget of KES 250,000,000",
    "Increased sales by 150000 shillings",
    "Paid 10 000 - 12 000 weekly",
    "Raised 1,500,000 in donations",
    "Targets of $50,000 monthly",
    "Handled 100 000 000 requests a year",
    # --- other numbers ---
    "P.O. Box 7010-00100 Nairobi",
    "Plot 12 Mombasa Road 00100",
    "Floor 7, Block B, Westlands",
    "P.O Box 10100 Nyeri",
    "Box 701-00100",
    "Version 2.0.1 of the API",
    "IPv4 address ranges such as 192.168.0.1",
    "Led a team of 15 engineers across 3 countries",
    "Reduced costs by 35% in 6 months",
    "Handled 1200 tickets per month",
    "ISO 9001:2015 certified",
    "Kenyan ID holder, driving licence class BCE",
    "GPA 3.8 out of 4.0",
    "Served 500+ customers daily",
    "One two three, easy as that",
    "five years of experience and nine awards",
    "Open from 7.30 to 17.00",
    "Between 08:00 and 17:00 weekdays",
    "Phase 1, phase 2 and phase 3 rollouts completed",
    "Tested on iOS 17.2 and Android 14",
    "C++ 2019 2020 2021 standards",
    "Learned Angular 15, React 18 and Vue 3",
    "10 years in logistics, 4 years as team lead, 2 years abroad",
    # --- technology and company names that look like contact details ---
    "ASP.NET and C# developer",
    "Experience with Node.js, Vue.js and Next.js",
    "Built realtime features with Socket.io",
    "Used .NET Core and Entity Framework",
    "Skilled at Outlook, Excel and Word",
    "Worked at Yahoo for three years",
    "Software engineer at Safaricom",
    "Developer @Safaricom",
    "Intern @ Google",
    "Worked with Instagram marketing campaigns",
    "Managed Facebook ads and Instagram content",
    "Social media: Instagram, TikTok and Twitter",
    "Experienced with WhatsApp Business API",
    "Instagram: marketing and growth",
    "Built a LinkedIn lead generation process",
    "Follow industry trends on Twitter and LinkedIn",
    "Used WhatsApp and Telegram for team coordination",
    "Insta influencers campaign manager",
    "Phone and email skills: handling calls and an email inbox",
    "Familiar with the dot net framework",
    "During the dot com boom my parents ran a shop",
    "E.g. managing budgets, i.e. forecasting",
    "Ph.D. candidate in Computer Science",
    # --- ordinary profile writing ---
    "Experienced accountant with a passion for numbers",
    "I look for new challenges at every step",
    "Available to start immediately",
    "Contact me through Lily",
    "Nairobi, Kenya",
    "Mombasa",
    "University of Nairobi",
    "Bachelor of Science in Computer Science",
    "Python",
    "I am good at talking to customers and I enjoy solving problems at scale.",
    "Reliable and hard-working, with a good attitude and strong team spirit",
    "Looking for a role where I can grow. Thanks for reading.",
    "Managed the front office at a hotel; trained 12 staff",
    "Customer service, billing and reconciliation",
    "Fluent in English and Kiswahili",
    "Dr. Wanjiru was my supervisor at the clinic",
    "At 9am every day we held a stand-up",
    "Built APIs.Increased uptime to 99.9% across 4 services",
    # --- known false positive: a 10 digit number starting with 0 cannot be told from a phone ---
    "Certificate No. 0123456789",
]


# What is known to go wrong. The tests allow nothing worse than this; if the detector improves,
# remove the entries (the tests still pass, but the report below then shows fewer).
KNOWN_MISSES = {
    "seven one two, three four five, six seven eight, with a zero in front",
    "call me on zero seven twelve three forty five six seventy eight",
    "j a n e @ g m a i l . c o m",
}
KNOWN_FALSE_POSITIVES = {"Certificate No. 0123456789"}


def results() -> tuple[list[tuple[str, str, list[str]]], list[tuple[str, list[str]]]]:
    """(missed positives with what was found, wrongly flagged negatives with what was found)."""
    missed = []
    for text, kind in POSITIVE:
        found = find_contact_details(text)
        if kind not in found:
            missed.append((text, kind, found))
    flagged = []
    for text in NEGATIVE:
        found = find_contact_details(text)
        if found:
            flagged.append((text, found))
    return missed, flagged


if __name__ == "__main__":
    missed, flagged = results()
    print(f"positives: {len(POSITIVE)}  false negatives (missed): {len(missed)}")
    for text, kind, found in missed:
        print(f"   MISSED  [{kind}] {text!r} -> {found}")
    print(f"negatives: {len(NEGATIVE)}  false positives (wrongly refused): {len(flagged)}")
    for text, found in flagged:
        print(f"   FLAGGED {text!r} -> {found}")
