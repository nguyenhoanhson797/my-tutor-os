import {
  LEGAL_CHALLENGE_PROVIDER,
  LEGAL_CDN_PROVIDER,
  LEGAL_CONTACT_EMAIL,
  LEGAL_EMAIL_PROVIDER,
  LEGAL_ENTITY_CITY,
  LEGAL_ENTITY_COUNTRY,
  LEGAL_ENTITY_NAME,
  LEGAL_HOSTING_PROVIDER,
  LEGAL_HOSTING_REGION,
  LEGAL_STORAGE_PROVIDER,
} from "../legal-shared";
import type { LegalCopy } from "../legal-types";

const ENTITY = `${LEGAL_ENTITY_NAME}, ${LEGAL_ENTITY_CITY}, ${LEGAL_ENTITY_COUNTRY}`;

const AGE =
  "Der Dienst richtet sich an Nutzer ab 16 Jahren. Wir erheben wissentlich keine personenbezogenen Daten von jüngeren Personen. Wenn Sie glauben, dass ein Kind ein Konto hat, kontaktieren Sie uns, und wir werden es löschen.";

export const de: LegalCopy = {
  privacy: {
    id: "privacy",
    title: "Datenschutzerklärung",
    intro:
      "Diese Erklärung beschreibt, welche Daten MyTutorOS bei der Nutzung speichert, wo diese Daten liegen, wie lange wir sie aufbewahren und wie Sie sie zurückerhalten oder löschen lassen. Sie gilt für Konten, Kurse, Lernfortschritte, hochgeladene Dateien und den Tutor. Sie gilt nicht für Websites, auf die wir verlinken.",
    sections: [
      {
        id: "who-we-are",
        title: "Wer wir sind",
        paragraphs: [
          `MyTutorOS ist der Dienst. Die juristische Person, die ihn betreibt und für Ihre personenbezogenen Daten verantwortlich ist, ist ${ENTITY}. Schreiben Sie bei Fragen zu dieser Erklärung an ${LEGAL_CONTACT_EMAIL}.`,
        ],
      },
      {
        id: "what-we-store",
        title: "Was wir speichern",
        paragraphs: [
          "Wir speichern, was der Dienst zum Funktionieren braucht. Sie können Ihre eigenen Datensätze unter Konto und Daten einsehen und entfernen.",
        ],
        bullets: [
          "Konto: Anzeigename, E-Mail-Adresse, ein gesalzener Passwort-Hash, ob Ihre E-Mail-Adresse bestätigt ist, und das Sitzungs-Cookie, das Sie angemeldet hält.",
          "Anmeldelinks: Wenn Sie Google verwenden, die Google-Konto-Kennung und die von Ihnen verknüpfte E-Mail-Adresse. Wiederherstellungs- und Bestätigungstoken werden gehasht gespeichert und laufen ab.",
          "Lernen: die Kurse, in die Sie eingeschrieben sind, Lektions- und Quizfortschritte, Versuche, gespeicherte Notizen sowie von Ihnen erstellte Planer- oder Plan-Datensätze.",
          "Erstellen: die von Ihnen erstellten Kurse, Lektionen, Fragen und Bilder, deren Versionen und die von Ihnen angewendeten Freigabeeinstellungen.",
          "Uploads: von Ihnen angehängte Dateien und Bilder, gespeichert in privatem Objektspeicher. Uploads werden vor der Auslieferung auf Malware geprüft.",
          "Tutor: Unterhaltungen, Nachrichten und Werkzeugergebnisse, wenn der KI-Tutor aktiviert ist, sowie die Gedächtnisnotizen, die er über Sie speichert, damit spätere Antworten Kontext haben.",
          "Anbieterschlüssel: Wenn Sie Ihren eigenen Modellanbieter verbinden, wird der Schlüssel verschlüsselt und nur mit seinen letzten vier Zeichen angezeigt.",
          "Einladungen: die E-Mail-Adresse, die Sie einladen, der Kurs und Arbeitsbereich, zu dem sie gehört, und ob die Einladung angenommen wurde.",
          "Betrieb: Ratenbegrenzungszähler, Anfrage- und Sicherheitsprotokolle sowie inhaltsfreie Prüfdatensätze, etwa wer wann einen Kurs entfernt hat.",
        ],
      },
      {
        id: "where-it-lives",
        title: "Wo die Daten liegen",
        paragraphs: [
          `Konto-, Kurs- und Lerndatensätze liegen in unserer PostgreSQL-Datenbank, die auf unserem eigenen Server selbst betrieben wird, und hochgeladene Dateien und erzeugte Bilder liegen in ${LEGAL_STORAGE_PROVIDER}, unserem selbst betriebenen S3-kompatiblen Objektspeicher. Beide laufen auf demselben Host wie der Dienst. Redis enthält kurzlebige Kennungen und Ratenbegrenzungszähler, nicht Ihre Inhalte. Der Dienst läuft auf ${LEGAL_HOSTING_PROVIDER} in der Region Singapur (${LEGAL_HOSTING_REGION}).`,
          `Transaktions-E-Mails werden über ${LEGAL_EMAIL_PROVIDER} (smtp-relay.brevo.com) als ${LEGAL_CONTACT_EMAIL} versendet. ${LEGAL_CDN_PROVIDER} stellt DNS und E-Mail-Routing bereit, und ${LEGAL_CHALLENGE_PROVIDER} stellt die Anmelde-Herausforderung bereit. Wenn ein Anbieter Daten außerhalb Ihres Landes verarbeitet, stützen wir uns auf die Standardvertragsklauseln dieses Anbieters. Wir stützen uns für keinen Anbieter auf einen Angemessenheitsbeschluss.`,
        ],
      },
      {
        id: "ai",
        title: "Der KI-Tutor",
        paragraphs: [
          "Der KI-Tutor und der Agent sind in der Startbereitstellung ausgeschaltet. Solange sie ausgeschaltet sind, werden Ihre Kursinhalte, Notizen und Nachrichten nicht an einen Modellanbieter gesendet.",
          "Wenn wir den Tutor aktivieren, sendet er die für Ihre Anfrage erforderlichen Inhalte an den von Ihnen oder vom Betreiber konfigurierten Modellanbieter und die Antwort zurück an Sie. Diese Erklärung nennt diesen Anbieter vor der Aktivierung. Wenn Sie Ihren eigenen Anbieterschlüssel speichern, verwenden wir ihn nur für Ihre Anfragen an diesen Anbieter; er wird im Ruhezustand verschlüsselt und kann nicht vollständig zurückgelesen werden.",
          "Sie können unter Konto, Was Ihr Agent weiß, einsehen, korrigieren, exportieren und löschen, was sich der Tutor merkt.",
        ],
      },
      {
        id: "why",
        title: "Warum wir verarbeiten",
        paragraphs: [
          "Wir verarbeiten personenbezogene Daten, um Ihr Konto zu erstellen und zu sichern, die von Ihnen angeforderten Kurse und Einladungen bereitzustellen, den Dienst zuverlässig zu halten, Missbrauch zu untersuchen und rechtliche Pflichten zu erfüllen. Soweit die DSGVO oder die UK-DSGVO gilt, sind unsere Grundlagen die Vertragserfüllung, unser berechtigtes Interesse am Betrieb eines sicheren Dienstes und die Einwilligung, wenn wir sie einholen.",
        ],
      },
      {
        id: "sharing",
        title: "Wer die Daten sonst sieht",
        paragraphs: [
          "Personen, mit denen Sie einen Kurs teilen, sehen diesen Kurs, nicht Ihre persönlichen Lerndatensätze. Mitglieder eines Arbeitsbereichs sehen die Inhalte des Arbeitsbereichs. Unsere Dienstleister verarbeiten Daten nach unseren Weisungen: Hosting, E-Mail und die Anmelde-Herausforderung. Wir verkaufen keine personenbezogenen Daten.",
          "Die Anmelde-Herausforderung verwendet Cloudflare Turnstile, wenn sie aktiviert ist; Google erhält die Anmeldeanfrage, wenn Sie „Weiter mit Google“ wählen.",
        ],
      },
      {
        id: "retention",
        title: "Wie lange wir speichern",
        paragraphs: [
          "Konto-, Kurs- und Lerndatensätze werden aufbewahrt, solange Ihr Konto besteht. Sie können das Konto jederzeit selbst löschen.",
          "Wenn Sie Ihr Konto löschen, sperren wir es zuerst, damit es nicht erneut verwendet werden kann, und löschen dann die in dieser Erklärung aufgeführten Datensätze: Einschreibungen, Fortschritte, Versuche, Notizen, Lernbefehle, Planer-, Plan-, Gedächtnis- und Beherrschungsdatensätze, Agentenaufgaben und Paketergebnisse. Wir widerrufen Sitzungen und Identitätstoken und löschen Ihre privaten Dateien endgültig.",
          "Ihre Kontozeile wird zu einem nicht identifizierenden deaktivierten Datensatz, damit Organisationsdatensätze ihre Verweise behalten. Die Fortschritte anderer Lernender werden nicht gelöscht. Von Ihnen geschriebene Entwürfe werden geleert; wenn Sie einen Kurs veröffentlicht haben, behält die veröffentlichte Version ihre Prüfsummen und wird einer menschlichen Prüfung zugeführt, und noch benötigte Lehrdateien werden unter Quarantäne gestellt.",
          "Das Löschjournal speichert nur Ihre Kontokennung, den Löschzeitpunkt und Abschlussmarker und wird mindestens 60 Tage lang aufbewahrt. Verschlüsselte Sicherungen werden 30 Tage lang aufbewahrt, sodass gelöschte Datensätze mit dem Ablauf der Sicherungen verschwinden. Uploads, die nie angehängt werden, laufen innerhalb von 24 Stunden ab. Anfrage- und Sicherheitsprotokolle werden bis zu 30 Tage lang aufbewahrt und enthalten keine Inhalte.",
        ],
      },
      {
        id: "choices",
        title: "Ihre Wahlmöglichkeiten und Rechte",
        paragraphs: [
          "Unter Konto und Daten können Sie eine Kopie Ihrer persönlichen Lerndatensätze herunterladen (Bestätigung mit Ihrem aktuellen Passwort), einsehen, was sich der Tutor merkt, und Ihr Konto löschen (Bestätigung mit Ihrem Passwort und durch Eingabe von DELETE).",
          `Je nachdem, wo Sie leben, haben Sie möglicherweise auch das Recht auf Auskunft, Berichtigung, Einschränkung oder Widerspruch gegen die Verarbeitung und auf Beschwerde bei einer Aufsichtsbehörde. Schreiben Sie an ${LEGAL_CONTACT_EMAIL}, und wir antworten innerhalb der gesetzlich vorgesehenen Frist.`,
        ],
      },
      {
        id: "cookies",
        title: "Cookies",
        paragraphs: [
          "Wir setzen ein Sitzungs-Cookie, damit Sie angemeldet bleiben. Es ist HttpOnly und für Seitenskripte nicht lesbar. Wenn die Anmelde-Herausforderung aktiviert ist, kann Cloudflare Turnstile ein eigenes Cookie setzen, um Menschen von Bots zu unterscheiden. Wir verwenden keine Werbe- oder standortübergreifenden Tracking-Cookies.",
        ],
      },
      {
        id: "children",
        title: "Kinder und Alter",
        paragraphs: [AGE],
      },
      {
        id: "changes",
        title: "Änderungen dieser Erklärung",
        paragraphs: [
          "Wenn wir ändern, wie wir personenbezogene Daten behandeln, aktualisieren wir diese Seite und informieren Sie bei wesentlichen Änderungen im Produkt oder per E-Mail, bevor die Änderung wirksam wird.",
        ],
      },
    ],
  },
  terms: {
    id: "terms",
    title: "Nutzungsbedingungen",
    intro:
      "Diese Bedingungen sind die Vereinbarung zwischen Ihnen und MyTutorOS für die Nutzung des gehosteten Dienstes. Mit der Erstellung eines Kontos akzeptieren Sie sie. Wenn Sie den Dienst für eine Organisation nutzen, bestätigen Sie, dass Sie sie für diese akzeptieren dürfen.",
    sections: [
      {
        id: "agreement",
        title: "Die Vereinbarung",
        paragraphs: [
          `Der Dienst wird von ${ENTITY} betrieben. Diese Bedingungen gelten für den gehosteten Dienst unter dieser Domain, nicht für eine Kopie, die Sie selbst betreiben.`,
        ],
      },
      {
        id: "accounts",
        title: "Konten",
        paragraphs: [
          "Geben Sie korrekte Kontodaten an und halten Sie Ihr Passwort geheim.",
          AGE,
          "Sie sind für Aktivitäten unter Ihrem Konto verantwortlich. Sagen Sie uns, wenn Sie glauben, dass jemand anderes Zugriff hat.",
        ],
      },
      {
        id: "acceptable-use",
        title: "Zulässige Nutzung",
        paragraphs: [
          "Laden Sie keine rechtswidrigen Inhalte hoch, verletzen Sie keine Rechte anderer, versuchen Sie nicht, die Mandantentrennung zu durchbrechen, andere Konten zu prüfen oder den Dienst zu überlasten, und nutzen Sie ihn nicht zum Versenden von Spam. Wir können ein Konto sperren, das den Dienst oder andere Personen gefährdet.",
        ],
      },
      {
        id: "your-content",
        title: "Ihre Inhalte",
        paragraphs: [
          "Sie behalten das Eigentum an den Kursen, Lektionen und Dateien, die Sie erstellen. Sie gewähren uns die Lizenz, die wir benötigen, um diese Inhalte zu hosten, zu sichern, zu scannen und den Personen anzuzeigen, mit denen Sie sie teilen. Sie sind dafür verantwortlich, die Rechte an dem zu haben, was Sie hochladen.",
          "Wenn Sie Ihr Konto löschen, wird der Umgang mit von Ihnen veröffentlichten Kursen in der Datenschutzerklärung beschrieben: Entwürfe werden geleert, veröffentlichte Versionen behalten Prüfsummen und werden einer menschlichen Prüfung zugeführt, und die Fortschritte anderer Lernender werden nicht gelöscht.",
        ],
      },
      {
        id: "sharing",
        title: "Teilen und Einladungen",
        paragraphs: [
          "Wenn Sie einen Kurs teilen, erhalten die eingeladenen Personen Zugriff auf diesen Kurs, nicht auf Ihre persönlichen Lerndatensätze. Einladungen sind einmalig und laufen ab. Eigentümer eines Arbeitsbereichs bestimmen, wer zu ihrem Arbeitsbereich gehört.",
        ],
      },
      {
        id: "ai",
        title: "KI-Funktionen",
        paragraphs: [
          "Der KI-Tutor und der Agent sind in der Startbereitstellung ausgeschaltet. Wenn sie aktiviert sind, werden Antworten von einem Modellanbieter erzeugt und können falsch sein. Verlassen Sie sich nicht auf sie für rechtliche, medizinische, finanzielle oder sicherheitskritische Beratung. Wenn Sie Ihren eigenen Anbieterschlüssel verbinden, gilt für Ihre Nutzung dieses Anbieters auch dessen Bedingungen.",
        ],
      },
      {
        id: "availability",
        title: "Verfügbarkeit und Änderungen",
        paragraphs: [
          "Der Dienst wird während der Startphase so angeboten, wie er ist. Wir können Funktionen ändern, pausieren oder zurückziehen und bemühen uns, Änderungen mitzuteilen, die Ihre Nutzung wesentlich betreffen. Wir versprechen keine ununterbrochene Verfügbarkeit.",
        ],
      },
      {
        id: "liability",
        title: "Gewährleistungsausschluss und Haftung",
        paragraphs: [
          "Soweit das Gesetz es zulässt, wird der Dienst ohne Gewährleistung bereitgestellt, und unsere Gesamthaftung ist auf den Gesamtbetrag begrenzt, den Sie uns in den zwölf Monaten vor dem Anspruch gezahlt haben. Nichts hier beschränkt eine Haftung, die gesetzlich nicht beschränkt werden kann, und nichts beseitigt Ihre Rechte als Verbraucher.",
        ],
      },
      {
        id: "notices",
        title: "Open-Source-Hinweise",
        paragraphs: [
          "Der Dienst läuft auf Open-Source-Software. Diese Anwendung ist Apache-2.0. Einige Komponenten behalten ihre eigenen Lizenzen, darunter zwei unter AGPL-3.0: PyMuPDF, das der Dienst zum Lesen und Rendern von PDFs verwendet, und MinIO, der Objektspeicher, der unverändert aus seinem festgelegten Upstream-Release gebaut wird. Jede Komponente und ihre Lizenz ist auf der Seite mit den Open-Source-Hinweisen (/licenses) aufgeführt, die für jede den Upstream-Quellcode verlinkt. Nichts in diesen Bedingungen beschränkt Rechte, die Sie unter diesen Lizenzen haben.",
        ],
      },
      {
        id: "termination",
        title: "Beendigung der Vereinbarung",
        paragraphs: [
          "Sie können die Nutzung des Dienstes jederzeit beenden und Ihr Konto löschen. Wir können den Zugang bei einem schwerwiegenden Verstoß gegen diese Bedingungen sperren oder beenden, mit Mitteilung, soweit dies praktikabel ist.",
        ],
      },
      {
        id: "law",
        title: "Anwendbares Recht",
        paragraphs: [
          "Diese Bedingungen unterliegen dem Recht von Viet Nam, und Streitigkeiten fallen in die Zuständigkeit der Gerichte von Ho Chi Minh City, Viet Nam.",
        ],
      },
      {
        id: "changes",
        title: "Änderungen dieser Bedingungen",
        paragraphs: [
          "Wir können diese Bedingungen im Zuge der Weiterentwicklung des Dienstes aktualisieren. Wir veröffentlichen die neue Version auf dieser Seite und informieren Sie bei wesentlichen Änderungen im Produkt oder per E-Mail, bevor sie wirksam werden. Wenn Sie den Dienst nach einer Änderung weiter nutzen, akzeptieren Sie die aktualisierten Bedingungen.",
        ],
      },
      {
        id: "contact",
        title: "Kontakt",
        paragraphs: [`Fragen zu diesen Bedingungen: ${LEGAL_CONTACT_EMAIL}.`],
      },
    ],
  },
};
