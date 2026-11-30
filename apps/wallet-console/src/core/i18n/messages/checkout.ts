import type { Entry } from '../entry';

export const checkoutMessages = {
  // Shared
  checkoutLoading: { en: 'Loading the checkout...', ja: 'チェックアウトを読み込んでいます…' },
  checkoutLoadFailed: {
    en: 'The checkout did not load.',
    ja: 'チェックアウトを読み込めませんでした。',
  },
  checkoutNotConfigured: {
    en: 'This deployment has no checkout service.',
    ja: 'このデプロイにはチェックアウトサービスがありません。',
  },
  checkoutUnavailable: {
    en: 'The checkout service gave no answer. Try again.',
    ja: 'チェックアウトサービスから応答がありません。もう一度お試しください。',
  },
  checkoutOrderNotFound: {
    en: 'This environment has no such order.',
    ja: 'この環境にその注文はありません。',
  },
  checkoutChangeUnknown: {
    en: 'There was no answer, so the change can be made or not made. Load the page again and look.',
    ja: '応答がないため、変更が反映されたかどうか分かりません。ページを再読み込みして確認してください。',
  },
  checkoutFirstSaveUnknown: {
    en: 'There was no answer, so the settings can be saved or not. Load the page again. If they are saved, make a new event secret.',
    ja: '応答がないため、設定が保存されたかどうか分かりません。ページを再読み込みしてください。保存されている場合は、新しいイベントシークレットを作成してください。',
  },
  checkoutCancel: { en: 'Cancel', ja: 'キャンセル' },
  checkoutClose: { en: 'Close', ja: '閉じる' },
  checkoutWorking: { en: 'Working...', ja: '処理しています…' },

  // Methods
  checkoutMethodCard: { en: 'Card', ja: 'カード' },
  checkoutMethodApplePay: { en: 'Apple Pay', ja: 'Apple Pay' },
  checkoutMethodGooglePay: { en: 'Google Pay', ja: 'Google Pay' },
  checkoutMethodKonbini: { en: 'Konbini', ja: 'コンビニ' },
  checkoutMethodBankTransfer: { en: 'Bank transfer', ja: '銀行振込' },
  checkoutMethodPayEasy: { en: 'Pay-easy', ja: 'ペイジー' },
  checkoutMethodPaypay: { en: 'PayPay', ja: 'PayPay' },
  checkoutMethodRakutenPay: { en: 'Rakuten Pay', ja: '楽天ペイ' },
  checkoutMethodMerpay: { en: 'Merpay', ja: 'メルペイ' },
  checkoutMethodAuPay: { en: 'au PAY', ja: 'au PAY' },
  checkoutMethodDBarai: { en: 'd Barai', ja: 'd払い' },
  checkoutMethodPaidy: { en: 'Paidy', ja: 'ペイディ' },
  checkoutMethodWithRail: { en: '{method}, {rail}', ja: '{method}（{rail}）' },

  // States
  checkoutStateNeedsReview: { en: 'Needs review', ja: '要確認' },
  checkoutStateDisputed: { en: 'Disputed', ja: '異議申し立て' },
  checkoutStateOpen: { en: 'Open', ja: '未払い' },
  checkoutStateWaits: { en: 'Waits for payment', ja: '支払い待ち' },
  checkoutStatePaid: { en: 'Paid', ja: '支払い済み' },
  checkoutStatePartlyRefunded: { en: 'Refunded {amount}', ja: '{amount} 返金済み' },
  checkoutStateRefunded: { en: 'Refunded', ja: '返金済み' },
  checkoutStateExpired: { en: 'Expired', ja: '期限切れ' },
  checkoutStateCancelled: { en: 'Cancelled', ja: 'キャンセル済み' },
  checkoutAttemptStarted: { en: 'Started', ja: '開始済み' },
  checkoutAttemptAction: { en: 'Waits for the customer', ja: '購入者の操作待ち' },
  checkoutAttemptFailed: { en: 'Failed', ja: '失敗' },
  checkoutRefundPending: { en: 'Pending', ja: '処理中' },
  checkoutRefundNoResult: { en: 'No result', ja: '結果不明' },
  checkoutRefundSucceeded: { en: 'Refunded', ja: '返金済み' },
  checkoutRefundFailed: { en: 'Failed', ja: '失敗' },

  // Orders
  checkoutOrdersTable: { en: 'Orders table', ja: '注文テーブル' },
  checkoutOrdersReviewOnly: { en: 'Needs review only', ja: '要確認のみ' },
  checkoutOrdersColOrder: { en: 'Order', ja: '注文' },
  checkoutOrdersColAmount: { en: 'Amount', ja: '金額' },
  checkoutOrdersColMethod: { en: 'Method', ja: '支払い方法' },
  checkoutOrdersColState: { en: 'State', ja: '状態' },
  checkoutOrdersLoading: { en: 'Loading orders...', ja: '注文を読み込んでいます…' },
  checkoutOrdersEmpty: {
    en: 'This environment has no orders yet.',
    ja: 'この環境にはまだ注文がありません。',
  },
  checkoutOrdersNoReview: { en: 'No order needs a review.', ja: '確認が必要な注文はありません。' },
  checkoutOrdersOlder: { en: 'Show older orders', ja: '以前の注文を表示' },
  checkoutOrdersOlderFailed: {
    en: 'The older orders did not load: {message}',
    ja: '以前の注文を読み込めませんでした: {message}',
  },

  // One order
  checkoutOrderBack: { en: 'All orders', ja: 'すべての注文' },
  checkoutOrderLoading: { en: 'Loading the order...', ja: '注文を読み込んでいます…' },
  checkoutOrderNoEmail: { en: 'No email address', ja: 'メールアドレスなし' },
  checkoutOrderCreated: { en: 'Created {time}', ja: '作成日時: {time}' },
  checkoutOrderPayments: { en: 'Payments', ja: '支払い' },
  checkoutOrderNoPayments: {
    en: 'The customer started no payment.',
    ja: '購入者はまだ支払いを開始していません。',
  },
  checkoutOrderUnexpected: { en: 'Money that arrived beside the order', ja: '注文外の入金' },

  // Review
  checkoutReviewMoney: {
    en: 'Money arrived that this order did not wait for. Refund it at the provider, or accept it, then end the review.',
    ja: 'この注文が待っていない入金がありました。決済事業者で返金するか受け入れて、確認を終了してください。',
  },
  checkoutReviewRefund: {
    en: 'A refund changed after its result. Look at the refunds of this order, then end the review.',
    ja: '返金の結果があとから変わりました。この注文の返金を確認してから、確認を終了してください。',
  },
  checkoutReviewItem: {
    en: '{amount} at {rail}, {time}',
    ja: '{amount}（{rail}、{time}）',
  },
  checkoutReviewWrongAmount: {
    en: 'The amount is not the amount of the order.',
    ja: '金額が注文の金額と一致しません。',
  },
  checkoutReviewNotActive: {
    en: 'The order did not wait for this payment any more.',
    ja: '注文はこの支払いをすでに待っていませんでした。',
  },
  checkoutReviewPlacePayment: {
    en: 'It is a part of a transfer, and the payment waits for the rest.',
    ja: '振込の一部です。支払いは残額を待っています。',
  },
  checkoutReviewPlaceBalance: {
    en: "It waits in the customer's balance at {rail}.",
    ja: '{rail} の購入者の残高にあります。',
  },
  checkoutReviewEnd: { en: 'End review', ja: '確認を終了' },
  checkoutReviewEnded: {
    en: 'Review ended. The records stay.',
    ja: '確認を終了しました。記録は残ります。',
  },
  checkoutReviewOutdated: {
    en: 'The order changed after you read it. Read it again, then end the review.',
    ja: '読み込み後に注文が変わりました。もう一度読んでから、確認を終了してください。',
  },

  // Refunds
  checkoutRefundsTitle: { en: 'Refunds', ja: '返金' },
  checkoutRefundNone: { en: 'No refunds.', ja: '返金はありません。' },
  checkoutRefundAmountLabel: { en: 'Amount, at most {amount}', ja: '金額（最大 {amount}）' },
  checkoutRefundReferenceLabel: { en: 'Your name for this refund', ja: 'この返金の名前' },
  checkoutRefundSubmit: { en: 'Refund with passkey', ja: 'パスキーで返金' },
  checkoutRefundAmountInvalid: {
    en: 'Enter an amount from {min} to {max}.',
    ja: '{min}〜{max} の金額を入力してください。',
  },
  checkoutRefundReferenceMissing: {
    en: 'Enter a name for the refund.',
    ja: '返金の名前を入力してください。',
  },
  checkoutRefundReferenceUsed: {
    en: 'This order already has a refund with this name.',
    ja: 'この注文には同じ名前の返金がすでにあります。',
  },
  checkoutRefundDone: { en: 'The refund is complete.', ja: '返金が完了しました。' },
  checkoutProviderRefundNotice: {
    en: '{rail} cannot refund this payment through the checkout. Refund it in the dashboard of {rail}, then record it here, so that the order and your server know.',
    ja: '{rail} では、このお支払いをチェックアウトから返金できません。{rail} の管理画面で返金してから、ここに記録してください。注文とお客様のサーバーに反映されます。',
  },
  checkoutProviderRefundTitle: {
    en: 'Record a refund made at {rail}',
    ja: '{rail} で行った返金を記録',
  },
  checkoutProviderRefundId: { en: '{rail} refund ID', ja: '{rail} の返金 ID' },
  checkoutProviderRefundIdHint: {
    en: 'The ID makes a second record of the same refund the same record.',
    ja: 'ID が同じ記録は、同じ返金の記録として扱います。',
  },
  checkoutProviderRefundIdMissing: {
    en: 'Enter the refund ID from the dashboard of the provider.',
    ja: '決済事業者の管理画面にある返金 ID を入力してください。',
  },
  checkoutProviderRefundIdUsed: {
    en: 'This order already has a record of this refund ID.',
    ja: 'この注文には、この返金 ID の記録がすでにあります。',
  },
  checkoutProviderRefundSubmit: { en: 'Record with passkey', ja: 'パスキーで記録' },
  checkoutProviderRefundUnknown: {
    en: 'There was no answer. Send the same record again: one refund ID never counts twice.',
    ja: '応答がありません。同じ記録をもう一度送ってください。同じ返金 ID が二重に数えられることはありません。',
  },
  checkoutProviderRefundName: { en: 'Made at {rail}', ja: '{rail} で返金' },
  checkoutRefundSent: {
    en: 'The provider has the refund. The money is on its way.',
    ja: '決済事業者が返金を受け付けました。返金は処理中です。',
  },
  checkoutRefundRefused: {
    en: 'The refund failed. You can make a new one with another name.',
    ja: '返金に失敗しました。別の名前で新しい返金を作成できます。',
  },
  checkoutRefundUnknown: {
    en: 'There was no answer. Send the same refund again: one name never refunds twice.',
    ja: '応答がありません。同じ返金をもう一度送信してください。同じ名前の返金が二重に行われることはありません。',
  },
  checkoutRefundCheck: { en: 'Check again', ja: '再確認' },
  checkoutRefundDecide: { en: 'Set the result', ja: '結果を設定' },
  checkoutDecideTitle: { en: 'Result of {reference}', ja: '{reference} の結果' },
  checkoutDecideLead: {
    en: 'The checkout cannot find this refund at {rail}. Look for a refund of {amount} in your {rail} dashboard, then say what it shows.',
    ja: 'チェックアウトは {rail} でこの返金を見つけられません。{rail} のダッシュボードで {amount} の返金を探し、結果を選んでください。',
  },
  checkoutDecideMade: { en: 'The refund is there', ja: '返金がある' },
  checkoutDecideMadeHint: {
    en: 'The order counts it as refunded.',
    ja: '注文はこの金額を返金済みとして扱います。',
  },
  checkoutDecideNotMade: { en: 'The refund is not there', ja: '返金がない' },
  checkoutDecideNotMadeHint: {
    en: 'The amount becomes free, and you can refund it again. If the refund was made, the customer gets the money twice.',
    ja: 'この金額を再び返金できるようになります。実際には返金されていた場合、二重に返金されます。',
  },
  checkoutDecideSubmit: { en: 'Set with passkey', ja: 'パスキーで設定' },
  checkoutDecideChoose: { en: 'Choose a result.', ja: '結果を選択してください。' },
  checkoutDecideDone: { en: 'The result is set.', ja: '結果を設定しました。' },

  // Settings: provider accounts
  checkoutSettingsReadOnly: {
    en: 'Only an owner, or an admin who can manage projects, can change these settings.',
    ja: 'これらの設定を変更できるのは、オーナー、またはプロジェクトを管理できる管理者だけです。',
  },
  checkoutAccountsTitle: { en: 'Provider accounts', ja: '決済事業者のアカウント' },
  checkoutAccountConnected: { en: 'Connected', ja: '接続済み' },
  checkoutAccountMissing: { en: 'Not connected', ja: '未接続' },
  checkoutAccountWebhook: { en: 'Webhook URL', ja: 'Webhook URL' },
  checkoutAccountCopyWebhook: {
    en: 'Copy the webhook URL of {rail}',
    ja: '{rail} のWebhook URLをコピー',
  },
  checkoutAccountKomojuNote: {
    en: "This key reaches your whole KOMOJU account. It's sealed with a key of its own.",
    ja: 'このキーはKOMOJUアカウント全体にアクセスできます。専用の鍵で暗号化されます。',
  },
  checkoutAccountConnect: { en: 'Connect {rail}', ja: '{rail} を接続' },
  checkoutAccountReplace: { en: 'Replace keys', ja: 'キーを変更' },
  checkoutAccountReplaceLabel: {
    en: 'Replace the keys of {rail}',
    ja: '{rail} のキーを変更',
  },
  checkoutAccountSaveFirst: {
    en: 'Save the settings once, then connect an account.',
    ja: '設定を一度保存してから、アカウントを接続してください。',
  },
  checkoutConnectLead: {
    en: 'Make a webhook in your {rail} dashboard with this URL. Then enter the keys.',
    ja: '{rail} のダッシュボードで、このURLのWebhookを作成してください。そのあとキーを入力します。',
  },
  checkoutConnectEvents: {
    en: 'Events to send: {events}',
    ja: '送信するイベント: {events}',
  },
  checkoutConnectPublishable: { en: 'Publishable key', ja: '公開可能キー' },
  checkoutConnectRestricted: { en: 'Restricted key', ja: '制限付きキー' },
  checkoutConnectSecret: { en: 'Secret key', ja: 'シークレットキー' },
  checkoutConnectWebhookSecret: { en: 'Webhook signing secret', ja: 'Webhook署名シークレット' },
  checkoutConnectStartsWith: { en: 'Starts with {prefix}', ja: '{prefix} で始まります' },
  checkoutConnectMissing: {
    en: 'Enter each key.',
    ja: 'すべてのキーを入力してください。',
  },
  checkoutConnectSubmit: { en: 'Connect with passkey', ja: 'パスキーで接続' },
  checkoutConnectDone: { en: '{rail} is connected.', ja: '{rail} を接続しました。' },

  // Settings: methods and events
  checkoutMethodsTitle: { en: 'Methods', ja: '支払い方法' },
  checkoutMethodsProvider: {
    en: 'Provider of {method} payments',
    ja: '{method} の決済事業者',
  },
  checkoutMethodOff: { en: 'Off', ja: 'オフ' },
  checkoutMethodNoAccount: {
    en: 'Not shown to customers: {rail} is not connected.',
    ja: '購入者には表示されません。{rail} が接続されていません。',
  },
  checkoutEventsTitle: { en: 'Events and vouchers', ja: 'イベントと払込票' },
  checkoutEventUrl: { en: 'Event URL of your server', ja: 'サーバーのイベントURL' },
  checkoutEventUrlHint: {
    en: 'Your server gets the state of each order here. Leave it empty to send no events.',
    ja: '各注文の状態がこのURLに送信されます。空欄の場合、イベントは送信されません。',
  },
  checkoutEventUrlInvalid: {
    en: 'Enter a URL that starts with https://.',
    ja: 'https:// で始まるURLを入力してください。',
  },
  checkoutVoucherDays: {
    en: 'Days that a voucher stays payable',
    ja: '払込票の有効日数',
  },
  checkoutVoucherDaysHint: {
    en: 'A whole number from 1 to 60. It is also the time for a bank transfer.',
    ja: '1〜60 の整数。銀行振込の期限にも使われます。',
  },
  checkoutVoucherDaysInvalid: {
    en: 'Enter a whole number of days from 1 to 60.',
    ja: '1〜60 の整数（日数）を入力してください。',
  },
  checkoutSettingsSave: { en: 'Save with passkey', ja: 'パスキーで保存' },
  checkoutSettingsChanged: {
    en: 'Another member changed these settings. Load the page again, then make your change.',
    ja: '別のメンバーが設定を変更しました。ページを再読み込みしてから変更してください。',
  },
  checkoutSettingsSaved: { en: 'Saved.', ja: '保存しました。' },

  // Settings: the look of the checkout
  checkoutThemeTitle: { en: 'Look of the checkout', ja: 'チェックアウトの見た目' },
  checkoutThemeLead: {
    en: 'The default for each page of this environment. A page that gives its own theme in checkout.open uses that one.',
    ja: 'この環境の各ページの既定です。checkout.open で独自のテーマを指定したページでは、そのテーマを使います。',
  },
  checkoutThemeAccent: { en: 'Accent color', ja: 'アクセントカラー' },
  checkoutThemeAccentPicker: { en: 'Pick the accent color', ja: 'アクセントカラーを選ぶ' },
  checkoutThemeAccentInvalid: {
    en: 'Enter a color as # and 3 or 6 hex digits, for example #2b7a52.',
    ja: '# と 3 桁または 6 桁の 16 進数で色を入力してください（例: #2b7a52）。',
  },
  checkoutThemeRadius: { en: 'Corner radius, px: {value}', ja: '角の丸み（px）: {value}' },
  checkoutThemeButtonHeight: {
    en: 'Button height, px: {value}',
    ja: 'ボタンの高さ（px）: {value}',
  },
  checkoutThemeFont: { en: 'Font', ja: 'フォント' },
  checkoutThemeFontSystem: { en: 'System font', ja: 'システムフォント' },
  checkoutThemeFontHint: {
    en: 'The checkout loads no font file. A device without this font shows its system font.',
    ja: 'チェックアウトはフォントファイルを読み込みません。このフォントがない端末では、システムフォントで表示します。',
  },
  checkoutThemePreview: { en: 'Preview of the checkout', ja: 'チェックアウトのプレビュー' },
  checkoutThemePay: { en: 'Pay {amount}', ja: '{amount} を支払う' },
  checkoutThemeReset: { en: 'Reset to Seams default', ja: 'Seams の既定に戻す' },

  // Settings: event secret
  checkoutSecretTitle: { en: 'Event secret', ja: 'イベントシークレット' },
  checkoutSecretLead: {
    en: 'Your server checks each event with this secret. You see it once, when it is made.',
    ja: 'サーバーはこのシークレットで各イベントを検証します。表示されるのは作成時の一度だけです。',
  },
  checkoutSecretReplace: { en: 'Make a new secret', ja: '新しいシークレットを作成' },
  checkoutSecretReplaceLead: {
    en: 'The old secret stops at once. Your server refuses the events until you give it the new one. The checkout sends them again for 30 days.',
    ja: '古いシークレットはすぐに無効になります。新しいシークレットを設定するまで、サーバーはイベントを拒否します。イベントは30日間再送されます。',
  },
  checkoutSecretReplaceSubmit: {
    en: 'Make it with passkey',
    ja: 'パスキーで作成',
  },
  checkoutSecretShown: {
    en: 'Copy the secret to your server now. It is not shown again.',
    ja: '今すぐシークレットをサーバーにコピーしてください。再表示されません。',
  },
  checkoutSecretCopy: { en: 'Copy the event secret', ja: 'イベントシークレットをコピー' },
  checkoutSecretSaved: { en: 'I saved it', ja: '保存しました' },
  checkoutSecretUnknown: {
    en: 'There was no answer, so the secret can be new or not. Make a new secret.',
    ja: '応答がないため、シークレットが新しくなったかどうか分かりません。新しいシークレットを作成してください。',
  },

  // Settings: domain of the device wallets
  checkoutDomainTitle: {
    en: 'Domain for Apple Pay and Google Pay',
    ja: 'Apple PayとGoogle Payのドメイン',
  },
  checkoutDomainLead: {
    en: 'Stripe shows these buttons only on a domain that it knows.',
    ja: 'Stripeは、登録済みのドメインでのみこれらのボタンを表示します。',
  },
  checkoutDomainLabel: { en: 'Domain of your shop', ja: 'ショップのドメイン' },
  checkoutDomainInvalid: {
    en: 'Enter a domain, for example shop.example.com.',
    ja: 'ドメインを入力してください（例: shop.example.com）。',
  },
  checkoutDomainSubmit: { en: 'Register with passkey', ja: 'パスキーで登録' },
  checkoutDomainDone: {
    en: '{domain} is registered at {rails}.',
    ja: '{domain} を {rails} に登録しました。',
  },
  checkoutDomainNoRail: {
    en: 'No connected provider needs a domain.',
    ja: 'ドメインの登録が必要な接続済みの事業者はありません。',
  },
} as const satisfies Record<string, Entry>;
