# Push is generic and sent only for waiting Choice Cards

Status: accepted.

A push is sent when a Choice Card starts waiting, to the devices of each Member it is addressed to (ADR 0008). Nothing else sends one: not a reply, not an answer. The Card store is the only thing push watches, so tools do not know push exists.

The payload is always the same: title "Hamkey", body "A Bot needs you", URL "/". It names no Bot, since a Personal Bot's name can be private, and quotes no question or option. `web-push` also encrypts it (RFC 8291), but the push service still learns that a push happened.

A new Card is stored marked as not yet announced, and the mark is removed once every addressee's device has been tried. A process killed in between leaves the mark, and the next start sends the push, so a Card does not go unannounced; a kill after the send and before the mark is removed sends it twice, and the phone shows one notification because they share a tag. A rerun of the tool call that made the Card sends nothing more. A push service that fails or cannot be reached is not tried again: the badge in the app still shows the Card. A subscription the service rejects with 404 or 410 is removed.

Subscriptions are kept per Member in `<dataDir>/push.json`, and a device belongs to one Member at a time. The endpoint must be an https address with a public-looking host name, because the server connects to it. The VAPID key pair is made once into `<dataDir>/vapid.json`; both files are mode 600. `HAMKEY_PUSH_SUBJECT` is the contact sent with each push.

`web-push` 3.6.7 is used instead of hand-written encryption: it implements RFC 8291 and RFC 8292 and is widely used. The sender sits behind `PushSender`, and tests use a recording fake.
