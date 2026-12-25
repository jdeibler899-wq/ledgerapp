CATEGORIES = ["Housing", "Groceries", "Dining", "Transportation", "Car payment", "Student loans",
              "Utilities", "Shopping", "Entertainment", "Health", "Travel", "Subscriptions",
              "Fees & interest", "Other", "Income", "Transfer"]
NOT_SPENDING = ("Income", "Transfer")

_PLAID_PRIMARY = {
    "INCOME": "Income", "TRANSFER_IN": "Transfer", "TRANSFER_OUT": "Transfer",
    "BANK_FEES": "Fees & interest", "ENTERTAINMENT": "Entertainment", "FOOD_AND_DRINK": "Dining",
    "GENERAL_MERCHANDISE": "Shopping", "HOME_IMPROVEMENT": "Shopping", "MEDICAL": "Health",
    "PERSONAL_CARE": "Health", "TRANSPORTATION": "Transportation", "TRAVEL": "Travel",
    "RENT_AND_UTILITIES": "Utilities",
}
_PLAID_DETAILED = {
    "FOOD_AND_DRINK_GROCERIES": "Groceries",
    "RENT_AND_UTILITIES_RENT": "Housing",
    "LOAN_PAYMENTS_CAR_PAYMENT": "Car payment",
    "LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT": "Student loans",
    "LOAN_PAYMENTS_MORTGAGE_PAYMENT": "Housing",
    # Paying a card moves money already counted at the time of purchase.
    "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT": "Transfer",
}
_KEYWORDS = [
    ("Groceries", ("grocery", "kroger", "aldi", "trader joe", "safeway", "publix", "meijer")),
    ("Dining", ("coffee", "starbucks", "mcdonald", "pizza", "restaurant", "doordash", "chipotle", "burger", "taco")),
    ("Transportation", ("gas", "shell", "speedway", "uber", "lyft", "parking")),
    ("Subscriptions", ("netflix", "spotify", "hulu", "streaming", "subscription")),
    ("Student loans", ("student", "nelnet", "mohela", "aidvantage", "edfinancial")),
    ("Utilities", ("electric", "water", "internet", "comcast", "verizon", "at&t", "t-mobile")),
    ("Housing", ("rent", "mortgage")),
    ("Shopping", ("amazon", "target", "walmart", "store")),
]


def from_plaid(pfc):
    pfc = pfc or {}
    return _PLAID_DETAILED.get(pfc.get("detailed")) or _PLAID_PRIMARY.get(pfc.get("primary"), "Other")


def guess(name, amount_cents):
    padded = " " + "".join(c if c.isalnum() or c in "&-" else " " for c in name.lower()) + " "
    for category, words in _KEYWORDS:
        if any(" " + w in padded for w in words):
            return category
    return "Income" if amount_cents < 0 else "Other"


def apply_rules(con, name, default):
    """Your own corrections win over any automatic category."""
    for r in con.execute("SELECT match, category FROM rules ORDER BY length(match) DESC"):
        if r["match"] in name.lower():
            return r["category"]
    return default
