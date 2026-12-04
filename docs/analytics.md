# Analytics

Firebase Analytics through React Native Firebase. **Android only**: iOS has no
Firebase app registered, its native modules are excluded in
`react-native.config.js`, and the SDK adapter there does nothing. React Native
Firebase cannot run in Expo Go; use a development or release build.

## Who owns what

| File in `src/services/analytics` | Responsibility |
| --- | --- |
| `events.ts` | The contract: every event name and its allowed property values |
| `analytics.ts` | Sending in order, for the right account |
| `policy.ts` | Which builds send data, and how it is labelled |
| `screenName.ts` | Route file to screen name |
| `useScreenTracking.ts`, `useForegroundVisit.ts` | When a screen counts as seen |
| `failureReason.ts` | Error to fixed category |
| `sdk.android.ts`, `sdk.ts` | The Firebase calls, and the do-nothing version |

## Events

| Event | Sent when | Properties |
| --- | --- | --- |
| `screen_view` | A visit to a visible screen starts | `screen_name` |
| `onboarding_started` | Get Started is pressed | |
| `otp_requested` | The server accepted a code request | `request`: first, resend |
| `otp_request_failed` | It did not | `request`, `reason` |
| `otp_verify_failed` | The code was not accepted | `reason` |
| `login` | The code was accepted and the session is stored | `method`, `profile`: complete, incomplete |
| `sign_up` | The profile becomes complete for the first time | `method` |
| `onboarding_completed` | Next or Skip on the photo step | `photo`: uploaded, skipped |
| `logout` | The user confirms logging out (not an expired session) | |
| `conversation_opened` | A conversation has loaded and is visible | `conversation_type`: direct, group |
| `conversation_open_failed` | It could not be opened | `reason` |
| `message_send_attempted` | A send or a Retry starts | `message_type`: text, image; `attempt`: first, retry |
| `message_send_failed` | That attempt failed | `message_type`, `attempt`, `failed_stage`: upload, send; `reason` |
| `message_send_confirmed` | The server has the message | `message_type`; `confirmed_by`: http, socket, history; `recovery`: none, retry, late_confirmation |
| `media_upload_started` | An upload starts or resumes | `purpose`: message_attachment, profile_avatar; `upload`: new, resumed |
| `media_upload_stage` | A stage finishes for the first time | `purpose`; `stage`: authorized, transferred, completed, assigned |
| `media_upload_failed` | A stage failed (leaving the screen is not a failure) | `purpose`, `failed_stage`, `reason` |

`reason` is one of network, invalid_request, invalid_file, not_allowed,
not_found, rate_limited, server_error, unknown.

To use a property in Firebase reports, register it as a custom dimension
(Analytics > Custom definitions), including `app_env`.

## Rules

**Nothing private.** Property values are fixed words, so message text, names,
phone numbers, conversation IDs, file names and server error messages do not
type-check. The only identifier sent is the backend account ID, as the user ID.

**A screen view is a visit.** The route must be focused, allowed by the route
guard, and the app must be in the foreground. Re-renders are the same visit;
changing route or returning from the background starts a new one.

**A message is confirmed once.** HTTP, socket and history can all report the same
message. Whichever comes first removes its saved outbox entry, and that removal
is what is counted. The entry survives a restart, so this holds after one too.

**Events belong to the account that caused them.** Each event remembers who was
signed in. Before sending, the SDK's user ID is made to match; if that fails the
event is dropped. Logout clears the user ID. The result of work started in a
session that has ended is not logged, so its send has an attempt and no outcome.

## Which builds send data

Every event, including those Firebase logs itself, carries `app_env`.

| Build | `app_env` | Sends |
| --- | --- | --- |
| Development bundle (Metro) | `development` | Only with `EXPO_PUBLIC_ANALYTICS_IN_DEV=true` |
| EAS `preview` | `preview` | Yes |
| EAS `production`, or a release build with no `EXPO_PUBLIC_APP_ENV` | `production` | Yes |

Filter reports to `app_env = production`. Native collection is off until the app
has applied this policy (`firebase.json`), and advertising IDs and ad signals are
off.

## Checking delivery on an Android device

Tests fake the SDK, so they do not prove delivery. With a build that includes the
current `firebase.json`:

```bash
# .env: EXPO_PUBLIC_ANALYTICS_IN_DEV=true, then restart Metro with --clear
adb shell setprop debug.firebase.analytics.app com.des_programmer.whatsappclone
adb shell setprop log.tag.FA VERBOSE
adb shell setprop log.tag.FA-SVC VERBOSE
adb logcat -s FA FA-SVC
```

Events appear in the log and in Firebase > Analytics > DebugView. Turn debug mode
off with `adb shell setprop debug.firebase.analytics.app .none.`.
