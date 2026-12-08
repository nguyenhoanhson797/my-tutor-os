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
} from "../legal-shared";
import type { LegalCopy } from "../legal-types";

const ENTITY = `${LEGAL_ENTITY_NAME}, ${LEGAL_ENTITY_CITY}, ${LEGAL_ENTITY_COUNTRY}`;

const AGE =
  "The service is intended for users aged 16 and over. Sign-up asks you to confirm that you are 16 or older, and we do not create an account if you are not. We do not yet offer a way for a parent or guardian to consent for a younger learner, so accounts for under-16s are not created. We do not knowingly collect personal data from anyone younger. If you believe a child has an account, contact us and we will delete it.";

export const pl: LegalCopy = {
  privacy: {
    id: "privacy",
    title: "Polityka prywatności",
    intro:
      "Niniejsza polityka opisuje, jakie dane MyTutorOS przechowuje podczas korzystania z usługi, gdzie te dane się znajdują, jak długo je przechowujemy oraz jak możesz je odzyskać lub usunąć. Obejmuje konta, kursy, dane dotyczące nauki, przesłane pliki i korepetytora. Nie obejmuje stron, do których prowadzą nasze linki.",
    sections: [
      {
        id: "who-we-are",
        title: "Kim jesteśmy",
        paragraphs: [
          `MyTutorOS to usługa. Podmiotem prawnym, który ją prowadzi i jest odpowiedzialny za Twoje dane osobowe, jest ${ENTITY}. W sprawach dotyczących niniejszej polityki napisz na adres ${LEGAL_CONTACT_EMAIL}.`,
        ],
      },
      {
        id: "what-we-store",
        title: "Co przechowujemy",
        paragraphs: [
          "Przechowujemy to, czego usługa potrzebuje do działania. Możesz przeglądać swoje rekordy i usuwać je w sekcji Konto i dane.",
        ],
        bullets: [
          "Konto: nazwa wyświetlana, adres e-mail, solony skrót hasła, informacja, czy adres e-mail został zweryfikowany, oraz plik cookie sesji, który utrzymuje Cię zalogowanym.",
          "Linki logowania: jeśli korzystasz z Google, identyfikator konta Google i powiązany adres e-mail. Tokeny odzyskiwania i weryfikacji są przechowywane w postaci skrótu i wygasają.",
          "Nauka: kursy, na które się zapisujesz, postępy w lekcjach i quizach, próby, zapisane notatki oraz tworzone przez Ciebie rekordy planisty lub planu.",
          "Tworzenie: tworzone przez Ciebie kursy, lekcje, pytania i obrazy, ich wersje oraz stosowane przez Ciebie ustawienia udostępniania.",
          "Przesłane pliki: pliki i obrazy, które dołączasz, przechowywane prywatnie na naszym serwerze. Przesłane pliki są skanowane pod kątem złośliwego oprogramowania przed udostępnieniem.",
          "Korepetytor: rozmowy, wiadomości i wyniki narzędzi, gdy korepetytor AI jest włączony, oraz notatki pamięci, które przechowuje na Twój temat, aby późniejsze odpowiedzi miały kontekst.",
          "Klucze dostawców: jeśli podłączysz własnego dostawcę modeli, klucz jest szyfrowany i wyświetlany wyłącznie jako jego ostatnie cztery znaki.",
          "Zaproszenia: adres e-mail, który zapraszasz, kurs i obszar roboczy, do którego należy, oraz informacja, czy zaproszenie zostało przyjęte.",
          "Eksploatacja: liczniki limitów szybkości, dzienniki żądań i bezpieczeństwa oraz pozbawione treści zapisy audytu, np. kto i kiedy usunął kurs.",
        ],
      },
      {
        id: "sensitive-data",
        title: "Sensitive personal data",
        paragraphs: [
          "Some of what you write can be sensitive personal data under Vietnamese law, for example information about your health, your beliefs or your private life. Notes, the tutor's memory of you and messages you send to the AI tutor can hold this kind of data. You can delete notes and memory items at any time.",
        ],
      },
      {
        id: "where-it-lives",
        title: "Gdzie znajdują się dane",
        paragraphs: [
          `Rekordy kont, kursów i nauki znajdują się w naszej bazie danych PostgreSQL na naszym własnym serwerze, a przesłane pliki i wygenerowane obrazy są przechowywane na dysku tego samego serwera. Redis przechowuje krótkotrwałe identyfikatory i liczniki limitów szybkości, a nie Twoje treści. Usługa działa na ${LEGAL_HOSTING_PROVIDER} w strefie ${LEGAL_HOSTING_REGION}.`,
          `Wiadomości e-mail transakcyjne są wysyłane przez ${LEGAL_EMAIL_PROVIDER} (smtp-relay.brevo.com) jako ${LEGAL_CONTACT_EMAIL}. ${LEGAL_CDN_PROVIDER} zapewnia DNS i routing poczty e-mail, a ${LEGAL_CHALLENGE_PROVIDER} zapewnia wyzwanie przy rejestracji. Some of our providers store or process data outside Viet Nam.`,
        ],
      },
      {
        id: "ai",
        title: "Korepetytor AI",
        paragraphs: [
          "Korepetytor AI i agent są wyłączeni we wdrożeniu startowym. Dopóki są wyłączeni, Twoje treści kursów, notatki i wiadomości nie są wysyłane do żadnego dostawcy modeli.",
          "Jeśli włączymy korepetytora, będzie on wysyłał treści potrzebne do realizacji Twojego żądania do dostawcy modeli skonfigurowanego przez Ciebie lub operatora, a odpowiedź do Ciebie. Niniejsza polityka wskaże tego dostawcę przed włączeniem. Jeśli zapiszesz własny klucz dostawcy, używamy go wyłącznie do Twoich żądań do tego dostawcy; jest szyfrowany w spoczynku i nie można go odczytać w całości.",
          "Możesz przeglądać, korygować, eksportować i usuwać to, co korepetytor pamięta, w sekcji Konto, Co wie Twój agent.",
        ],
      },
      {
        id: "why",
        title: "Dlaczego przetwarzamy dane",
        paragraphs: [
          "Przetwarzamy dane osobowe, aby utworzyć i zabezpieczyć Twoje konto, dostarczać zamówione kursy i zaproszenia, utrzymywać niezawodność usługi, badać nadużycia i wypełniać obowiązki prawne. Gdy ma zastosowanie RODO lub brytyjskie RODO, naszymi podstawami są wykonanie umowy, nasz uzasadniony interes w prowadzeniu bezpiecznej usługi oraz zgoda, gdy o nią prosimy.",
        ],
      },
      {
        id: "sharing",
        title: "Kto jeszcze widzi dane",
        paragraphs: [
          "Osoby, z którymi udostępniasz kurs, widzą ten kurs, a nie Twoje osobiste dane dotyczące nauki. Członkowie obszaru roboczego widzą treści obszaru roboczego. Nasi usługodawcy przetwarzają dane zgodnie z naszymi instrukcjami: hosting, poczta e-mail i wyzwanie przy rejestracji. Nie sprzedajemy danych osobowych.",
          "Wyzwanie przy rejestracji korzysta z Cloudflare Turnstile, gdy jest włączone; Google otrzymuje żądanie logowania, gdy wybierzesz Kontynuuj z Google.",
        ],
      },
      {
        id: "retention",
        title: "Jak długo przechowujemy dane",
        paragraphs: [
          "Rekordy kont, kursów i nauki są przechowywane przez cały czas istnienia Twojego konta. Możesz samodzielnie usunąć konto w dowolnym momencie.",
          "Gdy usuniesz konto, najpierw je wyłączamy, aby nie można było go ponownie użyć, a następnie usuwamy rekordy wymienione w niniejszej polityce: zapisy, postępy, próby, notatki, polecenia nauki, planistę, plan, pamięć i rekordy opanowania, zadania agenta i wyniki pakietów. Unieważniamy sesje i tokeny tożsamości oraz usuwamy Twoje prywatne pliki.",
          "Wiersz Twojego konta staje się nieidentyfikującym wyłączonym rekordem, aby rekordy organizacji zachowały swoje odwołania. Postępy innych uczniów nie są usuwane. Napisane przez Ciebie wersje robocze są opróżniane; jeśli opublikowałeś kurs, jego opublikowana wersja zachowuje sumy kontrolne i trafia do ręcznej weryfikacji, a potrzebne jej jeszcze pliki dydaktyczne są poddawane kwarantannie.",
          "Rejestr usunięć przechowuje wyłącznie identyfikator Twojego konta, czas usunięcia i znaczniki ukończenia, i jest przechowywany przez co najmniej 60 dni. Zaszyfrowane kopie zapasowe są przechowywane przez 30 dni, więc usunięte rekordy znikają wraz z wygasaniem kopii. Przesłane pliki, które nigdy nie zostaną dołączone, wygasają w ciągu 24 godzin. Dzienniki żądań i bezpieczeństwa są przechowywane do 30 dni i nie zawierają treści.",
        ],
      },
      {
        id: "choices",
        title: "Twoje wybory i prawa",
        paragraphs: [
          "W sekcji Konto i dane możesz pobrać kopię swoich osobistych danych dotyczących nauki (potwierdź aktualnym hasłem), przejrzeć to, co pamięta korepetytor, oraz usunąć konto (potwierdź hasłem i wpisując DELETE).",
          `You have the right to access, correct, restrict or object to processing, and to withdraw consent for optional purposes. We will acknowledge each request within 2 working days. We will complete access and correction requests within 10 days, erasure requests within 20 days, and restriction, objection and withdrawal-of-consent requests within 15 days, counted from when we receive the request. Write to ${LEGAL_CONTACT_EMAIL} to use these rights.`,
          "You may also complain to A05, the Department of Cybersecurity and High-Tech Crime Prevention, Ministry of Public Security of Viet Nam.",
        ],
      },
      {
        id: "cookies",
        title: "Pliki cookie",
        paragraphs: [
          "Ustawiamy jeden plik cookie sesji, aby utrzymać Cię zalogowanym. Jest on HttpOnly i nieczytelny dla skryptów strony. Jeśli wyzwanie przy rejestracji jest włączone, Cloudflare Turnstile może ustawić własny plik cookie, aby odróżnić osobę od bota. Nie używamy plików cookie reklamowych ani śledzących między witrynami.",
        ],
      },
      {
        id: "children",
        title: "Dzieci i wiek",
        paragraphs: [AGE],
      },
      {
        id: "breach",
        title: "Breach notice",
        paragraphs: [
          `If a breach of personal data could harm you, we will tell you without undue delay. The message will say when and how we found it, what kind of data was affected, what harm it could cause, what we have done and are doing, what you can do, and who to contact: ${LEGAL_CONTACT_EMAIL}.`,
          "We report a breach that may harm people to the authority, A05, within 72 hours of detection.",
        ],
      },
      {
        id: "changes",
        title: "Zmiany niniejszej polityki",
        paragraphs: [
          "Jeśli zmienimy sposób przetwarzania danych osobowych, zaktualizujemy tę stronę, a o istotnych zmianach poinformujemy Cię w produkcie lub e-mailem przed ich wejściem w życie.",
        ],
      },
    ],
  },
  terms: {
    id: "terms",
    title: "Warunki korzystania z usługi",
    intro:
      "Niniejsze warunki stanowią umowę między Tobą a MyTutorOS dotyczącą korzystania z hostowanej usługi. Tworząc konto, akceptujesz je. Jeśli korzystasz z usługi w imieniu organizacji, potwierdzasz, że możesz je w jej imieniu zaakceptować.",
    sections: [
      {
        id: "agreement",
        title: "Umowa",
        paragraphs: [
          `Usługa jest prowadzona przez ${ENTITY}. Niniejsze warunki obejmują hostowaną usługę w tej domenie, a nie kopię, którą prowadzisz samodzielnie.`,
        ],
      },
      {
        id: "accounts",
        title: "Konta",
        paragraphs: [
          "Podaj dokładne dane konta i zachowaj hasło w tajemnicy.",
          AGE,
          "Odpowiadasz za aktywność na swoim koncie. Powiedz nam, jeśli podejrzewasz, że ktoś inny ma dostęp.",
        ],
      },
      {
        id: "acceptable-use",
        title: "Dopuszczalne korzystanie",
        paragraphs: [
          "Nie przesyłaj treści bezprawnych, nie naruszaj praw innych osób, nie próbuj obejść izolacji dzierżawców, sondować innych kont ani przeciążać usługi, i nie używaj jej do wysyłania spamu. Możemy zawiesić konto, które stanowi zagrożenie dla usługi lub innych osób.",
        ],
      },
      {
        id: "your-content",
        title: "Twoje treści",
        paragraphs: [
          "Zachowujesz własność tworzonych kursów, lekcji i plików. Udzielasz nam licencji potrzebnej do hostowania, tworzenia kopii zapasowych, skanowania i wyświetlania tych treści osobom, którym je udostępniasz. Odpowiadasz za posiadanie praw do tego, co przesyłasz.",
          "Jeśli usuniesz konto, postępowanie z opublikowanymi przez Ciebie kursami opisano w Polityce prywatności: wersje robocze są opróżniane, opublikowane wersje zachowują sumy kontrolne i trafiają do ręcznej weryfikacji, a postępy innych uczniów nie są usuwane.",
        ],
      },
      {
        id: "sharing",
        title: "Udostępnianie i zaproszenia",
        paragraphs: [
          "Udostępnienie kursu daje zaproszonym osobom dostęp do tego kursu, a nie do Twoich osobistych danych dotyczących nauki. Zaproszenia są jednorazowe i wygasają. Właściciele obszaru roboczego kontrolują, kto do niego należy.",
        ],
      },
      {
        id: "ai",
        title: "Funkcje AI",
        paragraphs: [
          "Korepetytor AI i agent są wyłączeni we wdrożeniu startowym. Gdy zostaną włączone, odpowiedzi są generowane przez dostawcę modeli i mogą być błędne. Nie polegaj na nich w zakresie porad prawnych, medycznych, finansowych ani krytycznych dla bezpieczeństwa. Jeśli podłączysz własny klucz dostawcy, Twoje korzystanie z tego dostawcy podlega również jego warunkom.",
        ],
      },
      {
        id: "availability",
        title: "Dostępność i zmiany",
        paragraphs: [
          "Usługa jest oferowana w stanie, w jakim się znajduje, w okresie startowym. Możemy zmieniać, wstrzymywać lub wycofywać funkcje, a o zmianach istotnie wpływających na Twoje korzystanie staramy się informować. Nie obiecujemy nieprzerwanego dostępu.",
        ],
      },
      {
        id: "liability",
        title: "Wyłączenia i odpowiedzialność",
        paragraphs: [
          "W zakresie dozwolonym przez prawo usługa jest świadczona bez gwarancji, a nasza całkowita odpowiedzialność jest ograniczona do łącznej kwoty, jaką zapłaciłeś nam w dwunastu miesiącach przed roszczeniem. Nic tutaj nie ogranicza odpowiedzialności, której nie można ograniczyć prawnie, i nic nie usuwa Twoich praw konsumenta.",
        ],
      },
      {
        id: "notices",
        title: "Informacje o open source",
        paragraphs: [
          "Usługa działa na oprogramowaniu open source. Ta aplikacja jest objęta licencją Apache-2.0. Niektóre komponenty zachowują własne licencje, w tym dwa na licencji AGPL-3.0: PyMuPDF, którego usługa używa do odczytu i renderowania plików PDF, oraz MinIO, pamięć obiektowa, budowana bez zmian z przypiętego wydania upstream. Każdy komponent i jego licencja są wymienione na stronie informacji o open source (/licenses), która linkuje do źródła upstream każdego z nich. Nic w niniejszych warunkach nie ogranicza praw, które masz na mocy tych licencji.",
        ],
      },
      {
        id: "termination",
        title: "Zakończenie umowy",
        paragraphs: [
          "Możesz w każdej chwili zaprzestać korzystania z usługi i usunąć swoje konto. Możemy zawiesić lub zakończyć dostęp w przypadku poważnego naruszenia niniejszych warunków, z powiadomieniem, gdy jest to praktyczne.",
        ],
      },
      {
        id: "law",
        title: "Prawo właściwe",
        paragraphs: [
          "Niniejsze warunki podlegają prawu Viet Nam, a spory rozstrzygają sądy w Ho Chi Minh City, Viet Nam.",
        ],
      },
      {
        id: "changes",
        title: "Zmiany niniejszych warunków",
        paragraphs: [
          "Możemy aktualizować niniejsze warunki w miarę rozwoju usługi. Publikujemy nową wersję na tej stronie, a o istotnych zmianach informujemy w produkcie lub e-mailem przed ich wejściem w życie. Dalsze korzystanie z usługi po zmianie oznacza akceptację zaktualizowanych warunków.",
        ],
      },
      {
        id: "contact",
        title: "Kontakt",
        paragraphs: [`Pytania dotyczące niniejszych warunków: ${LEGAL_CONTACT_EMAIL}.`],
      },
    ],
  },
};
