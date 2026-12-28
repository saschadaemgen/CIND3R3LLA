# CCB-S6-040: the findings of the security review that concern the real panel

Product repository, branch `main`. After CCB-S6-035 is live, before CCB-S6-037. The operator's own software; he asked for
the review and for these repairs.

Source: `C:\Projects\_transfer\CCB-S6-039-report.md`, part 1, findings P1 to P13, with place, effect and smallest repair.
Places may have moved with CCB-S6-035. The demo findings (D) are not part of this order.

## Must be true afterwards

1. **P1:** no stored setting, no address and no message can put a character into a header that makes the process fail.
   Bad input is refused on saving with a plain sentence. A bad value already stored falls back to the default and is
   reported; the panel stays reachable.
2. **P2:** the address the application acts on is the visitor's real one and cannot be chosen by the visitor. **First
   look at the production host, read only**, whether nginx already takes care of it (`nginx -T`, `real_ip`), and say
   so. The check that asserts safety today tests the topology that really runs.
3. **P3:** no setting can put a foreign script on a page that shares its origin with the panel. The free script address
   goes, because it is unsafe. Say first whether any stream uses it. Existing streams look and act the same.
4. **P4:** the alert webhook refuses private and loopback addresses, also after a redirect and after the name is
   resolved.
5. **P5, P6:** a failure shows a plain sentence with a number, the detail is in the server's log. No error text and no
   sign-in secret stands in an address.
6. **P7, P9:** every place that opens a member's sound, video or picture names the expected format, allows no other
   source than the file itself, and has a limit for size and time. Update the bundled ffmpeg if a current one exists for
   this setup; otherwise say what holds it back.
7. **P8:** a member's SVG is never opened as a page in the panel's origin. Link previews lead only to http and https.
8. **P10 to P13** as the report proposes. The sign-in limit must not lock out the operator himself.

Every real file, song, video, stream and setting of today works as before.

## How to work

- **The repository is public.** Commit locally. Deploy first, push after the deploy is healthy, so that a repair is not
  readable before it is live. Commit messages and the decision entry say what holds now, not how it could be used.
- nginx and the systemd unit on the shared server: only this application's own files, a backup beside each, the syntax
  tested before a reload, no other site touched. If a change needs more than that, stop and report it.
- Each repair has a check that is red without it.

## Report

One table: finding, state today on production, what holds now, how checked. Then what you did not check. You may deploy
by yourself when the checks pass.
