# Chama Connect

A mobile app that lets any chama (a Kenyan informal savings group) run its merry-go-round digitally: register and admit members, track contributions, fine late payers, run a fair payout rotation, and settle up when someone leaves. It is not tied to any one bank.

Built with React Native (TypeScript) on Expo, with Firebase for sign-in and data.
Final project, SWE3090, USIU-Africa.

## What it does

| Area | How it works |
|---|---|
| Sign-in | Firebase Authentication (email and password). Each person also has a profile document in Firestore. |
| Joining | A new member requests to join and is **pending**. The chairperson approves or rejects. |
| Admission rule | The payout order is fixed when a cycle starts, so someone approved mid-cycle only joins the queue when the **next** cycle starts. |
| Contributions | Members record contributions against the current cycle. Payments are simulated (no M-Pesa or bank). |
| Fines | A member who is short once the due day has passed is fined once per cycle. The check runs when the chairperson opens the app, or on demand. |
| Payout rotation | Each cycle shuffles the active members (Fisher-Yates) into a random order. Nobody is paid twice until everyone has been paid, then a new cycle starts. |
| Exit and settlement | A member asks to leave and sees what they would receive or owe. The chairperson confirms. The settlement is saved and the member is removed from the current queue if still waiting. |

Settlement rule: `contributed - payouts already received - unpaid fines`. Positive means the group pays the member. Negative means the member owes the group.

## How it is built

Four layers, each only talking to the one below it:

1. **Screens** in `app/` (Expo Router).
2. **Contexts** in `contexts/` hold who is signed in and which chama they belong to.
3. **Services** in `utils/firestore.ts` are the only code that reads or writes the database.
4. **Firebase**: Authentication and Firestore. Every read and write is checked against `firestore.rules`.

The rules in `firestore.rules` decide the chairperson from the chama document itself (`chairpersonId`), not from the role stored on a user, so a member cannot approve people by editing the app.

The business rules for fines and settlement live in small pure files (`utils/fines.ts`, `utils/settlement.ts`) with no Firebase or React in them, so they are easy to test.

Firestore collections: `users`, `chamas`, `memberships`, `cycles`, `contributions`, `fines`, `payouts`.

## Running it

You need Node.js and the Expo Go app on an Android phone.

```
npm install
npx expo start -c
```

Scan the QR code with Expo Go. The Firebase project settings are in `config/firebase.ts`. These identify the project and are not secrets; the security rules protect the data.

### Publishing the Firestore rules and indexes

```
npm install -g firebase-tools
firebase login
firebase use --add
firebase deploy --only firestore
```

### Tests

```
npm test
```

These cover the settlement rule and the due-date and fine rules.

### Building an installable Android app

```
npm install -g eas-cli
eas login
eas build -p android --profile preview
```

## Known limitations

- Payments are simulated. There is no M-Pesa or bank integration.
- Fines are applied when the chairperson opens the app or taps the button, not by a scheduled server job. A scheduled Cloud Function is the planned next step (it needs the Firebase Blaze plan).
- The random order is generated on the chairperson's phone when they start a cycle.
- Any signed-in user can read any chama's data, and members can update their own running totals. Moving totals and fines into a Cloud Function would let the rules be stricter.
- Only the chama and membership data update live. Other lists load when a screen opens.
- Loans and interest are out of scope.

## Project structure

```
app/          screens (Expo Router)
components/   shared UI pieces
config/       Firebase setup and the demo-mode switch
contexts/     AuthContext, ChamaContext
types/        TypeScript types for the data
utils/        Firestore service layer, fines.ts, settlement.ts
tests/        unit tests for the pure rules
firestore.rules, firestore.indexes.json, firebase.json   database security and indexes
```
