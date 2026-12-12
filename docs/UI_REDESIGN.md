# UI redesign

The interface uses near-black backgrounds, charcoal panels, bright green and red market signals, Inter typography, compact navigation, and rounded trading surfaces inspired by the supplied Backpack screenshots. Existing authentication, account, order, oracle, and administrator checks remain in place.

## Component references

These are independently implemented adaptations of the linked interaction patterns, rather than installed upstream components. All supplied reference pages were retrieved during implementation.

| Reference | Implementation |
| --- | --- |
| https://bencho.dev/blocks/toast-stack | `ToastStack`, global order notifications; hover or keyboard focus fans out notifications |
| https://bencho.dev/blocks/asset-swap | `AssetSwap`, live USD/USDC conversion using market marks, reversible selectors, and quantity handoff into the order ticket |
| https://bencho.dev/blocks/slide-confirm | `SlideConfirm`, order placement with pointer and keyboard operation; pointer confirmation must begin on the handle |
| https://bencho.dev/blocks/one-time-code | `CodeInput`, reusable single-field OTP boxes with paste/autofill; not connected to authentication |
| https://bencho.dev/blocks/seek | `Seek`, expands search and its containing navigation; filters available markets |
| https://bencho.dev/blocks/dock | Compact navigation with hover emphasis and adjacent icon scaling |
| https://bencho.dev/blocks/liq-toggle | `LiquidToggle`, toggles order risk details |
| https://bencho.dev/blocks/pull | `MarketCards`, downward pull and a Refresh button invoke the existing dashboard refresh |
| https://bencho.dev/blocks/wake-slider | `WakeSlider`, keyboard accessible native range with a bar wake for leverage |
| https://ui.aceternity.com/interactions/matrix-trail | `MatrixFooter`, red/green dollar, bitcoin, SOL characters with a fading pointer trail |
| https://skiper-ui.com/v1/skiper106 | Smooth caret in the conversion amount input |
| https://skiper-ui.com/v1/skiper105 | Conversion amount text scales as its length increases |
| https://skiper-ui.com/v1/skiper37 | `AnimatedNumber`, account balances interpolate when values update |
| https://skiper-ui.com/v1/skiper87 | Soft edge masking in the footer; the original scroll-fade interaction was not reproduced |
| https://lab.xevrion.dev/lab/segmented-control | `SegmentedControl`, used for home market filters |
| https://lab.xevrion.dev/lab/upload-button | Animated pending labels in authentication, deposits, and order confirmation |

## Behavior and limitations

- The public home page uses explicitly labeled illustrative prices. Authenticated market cards use the existing API/WebSocket data and show an awaiting-data state when unavailable.
- Dollar conversion calculates values using live market marks and transfers the resulting quantity into the selected order ticket. This is a calculator and order-sizing flow, not a spot swap or balance settlement service.
- The OTP input is available for future integration. Sign-in still uses the existing username/password API; no false verification step was added.
- Slide confirmation preserves existing order validation and blocks implicit form submission without approval from the slider.
- Motion respects reduced-motion preferences. Native range controls support keyboard input; search supports Escape.

## Verification

- TypeScript check passed.
- Production Vite build passed using `--configLoader runner`, which avoids sandbox directory traversal errors from the default config bundler.
- Frontend tests: 7 passed, 0 failed.
- Visually inspected public home screenshots at 1440px and 390px. Files are under `.taste-skill/shots/`.
- GATE: ERROR. The automated design gate timed out without walking either viewport. It reported no evaluated failures, but copy, layout, contrast, performance, and interaction checks are not certified. Standalone screenshot capture subsequently succeeded with headless-browser filesystem access.
- Authenticated pages and live order execution were not browser-tested against a running backend.
- The production bundle still triggers Vite's 500kB chunk-size advisory.

## Correction after design review

Restored the original landing component and its stylesheet, shader, typography, and font/icon links. Authenticated routes now have a scoped monochrome liquid control theme. Green/red control colors are reserved for order direction. The sidebar uses fixed positioning with matching responsive content offsets.

Replaced the invisible native-range confirmation with a visible pointer-captured drag button, ref-based progress at release, cancellation, duplicate guards, and keyboard confirmation. Added a reusable spring-caret `AnimatedInput` and applied it to order price/quantity, authentication, deposits, and profile collateral, including responsive numeric font sizing. Existing order validation and feed/oracle guards remain active.

TypeScript, production build, and the seven frontend tests pass. Visually checked the restored landing at 1440px. Live order placement still requires an available market, a connected feed, a healthy oracle, and sufficient margin; it has not been submitted against a running backend in this session.

## Interaction and layout fixes

- Market cards retain an 18px corner radius and no longer inherit the global circular-button shape. Positions and orders tabs use flat liquid pills without drop shadows.
- Removed page-wide text-selection suppression. The order handle now uses Framer Motion drag constraints; full drags submit once, partial/cancelled drags do not, and keyboard confirmation remains available. Existing connectivity, oracle, margin and input checks remain enforced.
- Removed the Open Positions risk/liquidation shortcut. Simplified the navbar and reused the original white circular landing logo in the dashboard.
- Added anchored, keyboard-accessible select menus to conversion assets, trading markets, and administrator selections, inspired by https://lab.xevrion.dev/lab/select-menu.
- Sell-side leverage, focus, caret, toggle, and confirmation accents now share a red direction token. Other controls remain neutral.
- The footer occupies at least 58vh, includes five route links, and uses randomly distributed green, yellow and red character glows.
- Order placement, closing and cancellation use stacked notifications. An authenticated observer polls the existing account-scoped liquidation endpoint every five seconds for new liquidation and ADL records. Initial history is seeded silently; records are deduplicated during the session.

### Targeted real-browser verification

Used an isolated local fixture with a mocked order/account API; no real orders or balances were changed. Playwright checks passed for buy and sell drag submissions (one request per completed gesture), partial drag rejection, pointer cancellation, keyboard confirmation, long-number font shrinking and animated caret, dropdown mouse/keyboard selection, USD conversion math, conversion-to-order quantity handoff, rectangular card geometry, a footer taller than half the viewport, and cancel/liquidation/ADL notifications. The existing seven frontend tests, TypeScript, and production build also pass. Full live-backend execution is not certified. Vite still reports its existing bundle-size advisory.

The temporary browser fixture and assertion scripts are archived under `.taste-skill/`; they are excluded from the production app entry. The earlier broad visual gate timed out; targeted browser checks above are the current verification evidence.
