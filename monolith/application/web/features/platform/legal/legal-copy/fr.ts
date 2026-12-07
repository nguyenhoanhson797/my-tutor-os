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

export const fr: LegalCopy = {
  privacy: {
    id: "privacy",
    title: "Politique de confidentialité",
    intro:
      "La présente politique décrit ce que MyTutorOS conserve lorsque vous utilisez le service, où ces données se trouvent, combien de temps nous les gardons et comment vous pouvez les récupérer ou les supprimer. Elle couvre les comptes, les cours, les données d'apprentissage, les fichiers téléversés et le tuteur. Elle ne couvre pas les sites vers lesquels nous renvoyons.",
    sections: [
      {
        id: "who-we-are",
        title: "Qui nous sommes",
        paragraphs: [
          `MyTutorOS est le service. L'entité juridique qui l'exploite et qui est responsable de vos données personnelles est ${ENTITY}. Écrivez à ${LEGAL_CONTACT_EMAIL} pour toute question relative à la présente politique.`,
        ],
      },
      {
        id: "what-we-store",
        title: "Ce que nous conservons",
        paragraphs: [
          "Nous conservons ce dont le service a besoin pour fonctionner. Vous pouvez consulter vos propres enregistrements et les supprimer dans Compte et données.",
        ],
        bullets: [
          "Compte : nom d'affichage, adresse e-mail, un hachage de mot de passe salé, le fait que votre adresse e-mail soit vérifiée et le cookie de session qui vous garde connecté.",
          "Liens de connexion : si vous utilisez Google, l'identifiant du compte Google et l'adresse e-mail que vous avez associée. Les jetons de récupération et de vérification sont stockés sous forme hachée et expirent.",
          "Apprentissage : les cours auxquels vous vous inscrivez, la progression dans les leçons et les quiz, les tentatives, les notes que vous enregistrez et les enregistrements de planificateur ou de plan que vous créez.",
          "Création : les cours, leçons, questions et images que vous créez, leurs versions et les paramètres de partage que vous appliquez.",
          "Fichiers téléversés : les fichiers et images que vous joignez, stockés de façon privée sur notre serveur. Les fichiers téléversés sont analysés à la recherche de logiciels malveillants avant d'être servis.",
          "Tuteur : les conversations, messages et résultats d'outils lorsque le tuteur IA est activé, ainsi que les notes de mémoire qu'il conserve à votre sujet pour que les réponses ultérieures aient du contexte.",
          "Clés de fournisseur : si vous connectez votre propre fournisseur de modèle, la clé est chiffrée et affichée uniquement par ses quatre derniers caractères.",
          "Invitations : l'adresse e-mail que vous invitez, le cours et l'espace de travail auxquels elle appartient, et si l'invitation a été acceptée.",
          "Exploitation : compteurs de limitation de débit, journaux de requêtes et de sécurité, et enregistrements d'audit sans contenu, par exemple qui a supprimé un cours et quand.",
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
        title: "Où se trouvent les données",
        paragraphs: [
          `Les enregistrements de compte, de cours et d'apprentissage se trouvent dans notre base de données PostgreSQL sur notre propre serveur, et les fichiers téléversés et images générées sont stockés sur le disque de ce même serveur. Redis contient des identifiants de courte durée et des compteurs de limitation de débit, pas votre contenu. Le service s'exécute sur ${LEGAL_HOSTING_PROVIDER}, dans la zone ${LEGAL_HOSTING_REGION}.`,
          `Les e-mails transactionnels sont envoyés via ${LEGAL_EMAIL_PROVIDER} (smtp-relay.brevo.com) sous ${LEGAL_CONTACT_EMAIL}. ${LEGAL_CDN_PROVIDER} fournit le DNS et le routage des e-mails, et ${LEGAL_CHALLENGE_PROVIDER} fournit le défi d'inscription. Some of our providers store or process data outside Viet Nam.`,
        ],
      },
      {
        id: "ai",
        title: "Le tuteur IA",
        paragraphs: [
          "Le tuteur IA et l'agent sont désactivés dans le déploiement de lancement. Tant qu'ils sont désactivés, le contenu de vos cours, vos notes et vos messages ne sont envoyés à aucun fournisseur de modèle.",
          "Si nous activons le tuteur, il enverra le contenu nécessaire à votre demande au fournisseur de modèle que vous ou l'opérateur avez configuré, et la réponse vous sera renvoyée. La présente politique nommera ce fournisseur avant l'activation. Si vous enregistrez votre propre clé de fournisseur, nous l'utilisons uniquement pour vos demandes adressées à ce fournisseur ; elle est chiffrée au repos et ne peut pas être relue intégralement.",
          "Vous pouvez consulter, corriger, exporter et supprimer ce que le tuteur mémorise dans Compte, Ce que votre agent sait.",
        ],
      },
      {
        id: "why",
        title: "Pourquoi nous traitons ces données",
        paragraphs: [
          "Nous traitons des données personnelles pour créer et sécuriser votre compte, fournir les cours et les invitations que vous demandez, maintenir la fiabilité du service, enquêter sur les abus et respecter nos obligations légales. Lorsque le RGPD ou le RGPD britannique s'applique, nos bases sont l'exécution d'un contrat, notre intérêt légitime à exploiter un service sûr et le consentement lorsque nous le demandons.",
        ],
      },
      {
        id: "sharing",
        title: "Qui d'autre voit les données",
        paragraphs: [
          "Les personnes avec qui vous partagez un cours voient ce cours, pas vos données d'apprentissage personnelles. Les membres d'un espace de travail voient le contenu de l'espace de travail. Nos prestataires traitent des données sur nos instructions : hébergement, e-mail et défi d'inscription. Nous ne vendons pas de données personnelles.",
          "Le défi d'inscription utilise Cloudflare Turnstile lorsqu'il est activé ; Google reçoit la demande de connexion lorsque vous choisissez Continuer avec Google.",
        ],
      },
      {
        id: "retention",
        title: "Combien de temps nous conservons les données",
        paragraphs: [
          "Les enregistrements de compte, de cours et d'apprentissage sont conservés tant que votre compte existe. Vous pouvez supprimer le compte vous-même à tout moment.",
          "Lorsque vous supprimez votre compte, nous le désactivons d'abord pour qu'il ne puisse plus être utilisé, puis nous supprimons les enregistrements énumérés dans la présente politique : inscriptions, progression, tentatives, notes, commandes d'apprentissage, planificateur, plan, mémoire et enregistrements de maîtrise, tâches d'agent et résultats de paquets. Nous révoquons les sessions et les jetons d'identité et purgeons vos fichiers privés.",
          "La ligne de votre compte devient un enregistrement désactivé non identifiant afin que les enregistrements d'organisation conservent leurs références. La progression des autres apprenants n'est pas supprimée. Les brouillons que vous avez écrits sont vidés ; si vous avez publié un cours, sa version publiée conserve ses sommes de contrôle et est soumise à une revue humaine, et les fichiers pédagogiques dont elle a encore besoin sont mis en quarantaine.",
          "Le registre des suppressions ne stocke que l'identifiant de votre compte, l'heure de suppression et les marqueurs d'achèvement, et il est conservé au moins 60 jours. Les sauvegardes chiffrées sont conservées 30 jours, de sorte que les enregistrements supprimés disparaissent à mesure que les sauvegardes expirent. Les fichiers téléversés qui ne sont jamais joints expirent dans les 24 heures. Les journaux de requêtes et de sécurité sont conservés jusqu'à 30 jours et ne contiennent pas de contenu.",
        ],
      },
      {
        id: "choices",
        title: "Vos choix et vos droits",
        paragraphs: [
          "Dans Compte et données, vous pouvez télécharger une copie de vos données d'apprentissage personnelles (confirmez avec votre mot de passe actuel), consulter ce que le tuteur mémorise et supprimer votre compte (confirmez avec votre mot de passe et en saisissant DELETE).",
          `You have the right to access, correct, restrict or object to processing, and to withdraw consent for optional purposes. We will acknowledge each request within 2 working days. We will complete access and correction requests within 10 days, erasure requests within 20 days, and restriction, objection and withdrawal-of-consent requests within 15 days, counted from when we receive the request. Write to ${LEGAL_CONTACT_EMAIL} to use these rights.`,
          "You may also complain to A05, the Department of Cybersecurity and High-Tech Crime Prevention, Ministry of Public Security of Viet Nam.",
        ],
      },
      {
        id: "cookies",
        title: "Cookies",
        paragraphs: [
          "Nous déposons un cookie de session pour vous garder connecté. Il est HttpOnly et illisible par les scripts de la page. Si le défi d'inscription est activé, Cloudflare Turnstile peut déposer son propre cookie pour distinguer une personne d'un robot. Nous n'utilisons pas de cookies publicitaires ni de suivi intersite.",
        ],
      },
      {
        id: "children",
        title: "Enfants et âge",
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
        title: "Modifications de la présente politique",
        paragraphs: [
          "Si nous modifions la manière dont nous traitons les données personnelles, nous mettons à jour cette page et, pour les changements importants, nous vous en informons dans le produit ou par e-mail avant leur entrée en vigueur.",
        ],
      },
    ],
  },
  terms: {
    id: "terms",
    title: "Conditions d'utilisation",
    intro:
      "Les présentes conditions constituent l'accord entre vous et MyTutorOS pour l'utilisation du service hébergé. En créant un compte, vous les acceptez. Si vous utilisez le service pour une organisation, vous confirmez que vous pouvez les accepter en son nom.",
    sections: [
      {
        id: "agreement",
        title: "L'accord",
        paragraphs: [
          `Le service est exploité par ${ENTITY}. Les présentes conditions couvrent le service hébergé sur ce domaine, et non toute copie que vous exécutez vous-même.`,
        ],
      },
      {
        id: "accounts",
        title: "Comptes",
        paragraphs: [
          "Fournissez des informations de compte exactes et gardez votre mot de passe secret.",
          AGE,
          "Vous êtes responsable de l'activité exercée sous votre compte. Dites-nous si vous pensez que quelqu'un d'autre y a accès.",
        ],
      },
      {
        id: "acceptable-use",
        title: "Utilisation acceptable",
        paragraphs: [
          "Ne téléversez pas de contenu illicite, ne portez pas atteinte aux droits d'autrui, ne tentez pas de contourner l'isolation des locataires, de sonder d'autres comptes ou de surcharger le service, et ne l'utilisez pas pour envoyer du spam. Nous pouvons suspendre un compte qui met le service ou d'autres personnes en danger.",
        ],
      },
      {
        id: "your-content",
        title: "Votre contenu",
        paragraphs: [
          "Vous conservez la propriété des cours, leçons et fichiers que vous créez. Vous nous accordez la licence nécessaire pour héberger, sauvegarder, analyser et afficher ce contenu auprès des personnes avec qui vous le partagez. Il vous appartient de détenir les droits sur ce que vous téléversez.",
          "Si vous supprimez votre compte, le traitement des cours que vous avez publiés est décrit dans la Politique de confidentialité : les brouillons sont vidés, les versions publiées conservent leurs sommes de contrôle et sont soumises à une revue humaine, et la progression des autres apprenants n'est pas supprimée.",
        ],
      },
      {
        id: "sharing",
        title: "Partage et invitations",
        paragraphs: [
          "Partager un cours donne aux personnes que vous invitez accès à ce cours, et non à vos données d'apprentissage personnelles. Les invitations sont à usage unique et expirent. Les propriétaires d'un espace de travail contrôlent qui en fait partie.",
        ],
      },
      {
        id: "ai",
        title: "Fonctionnalités d'IA",
        paragraphs: [
          "Le tuteur IA et l'agent sont désactivés dans le déploiement de lancement. Lorsqu'ils sont activés, les réponses sont générées par un fournisseur de modèle et peuvent être erronées. Ne vous y fiez pas pour des conseils juridiques, médicaux, financiers ou critiques pour la sécurité. Si vous connectez votre propre clé de fournisseur, votre utilisation de ce fournisseur est également régie par ses conditions.",
        ],
      },
      {
        id: "availability",
        title: "Disponibilité et modifications",
        paragraphs: [
          "Le service est proposé en l'état pendant la période de lancement. Nous pouvons modifier, suspendre ou retirer des fonctionnalités, et nous nous efforçons de vous informer des changements qui affectent sensiblement votre utilisation. Nous ne promettons pas une disponibilité ininterrompue.",
        ],
      },
      {
        id: "liability",
        title: "Garanties et responsabilité",
        paragraphs: [
          "Dans la mesure permise par la loi, le service est fourni sans garantie, et notre responsabilité totale est limitée au montant total que vous nous avez payé au cours des douze mois précédant la réclamation. Rien ici ne limite une responsabilité qui ne peut pas être limitée par la loi, et rien ne supprime vos droits de consommateur.",
        ],
      },
      {
        id: "notices",
        title: "Mentions open source",
        paragraphs: [
          "Le service fonctionne avec des logiciels open source. Cette application est sous Apache-2.0. Certains composants conservent leurs propres licences, dont deux sous AGPL-3.0 : PyMuPDF, que le service utilise pour lire et afficher les PDF, et MinIO, le stockage d'objets, construit sans modification à partir de sa version amont épinglée. Chaque composant et sa licence sont répertoriés sur la page des mentions open source (/licenses), qui renvoie au code source amont de chacun. Rien dans les présentes conditions ne restreint les droits que vous avez au titre de ces licences.",
        ],
      },
      {
        id: "termination",
        title: "Fin de l'accord",
        paragraphs: [
          "Vous pouvez cesser d'utiliser le service et supprimer votre compte à tout moment. Nous pouvons suspendre ou mettre fin à l'accès en cas de violation grave des présentes conditions, avec préavis lorsque cela est possible.",
        ],
      },
      {
        id: "law",
        title: "Droit applicable",
        paragraphs: [
          "Les présentes conditions sont régies par le droit du Viet Nam, et les litiges relèvent des tribunaux de Ho Chi Minh City, Viet Nam.",
        ],
      },
      {
        id: "changes",
        title: "Modifications des présentes conditions",
        paragraphs: [
          "Nous pouvons mettre à jour les présentes conditions au fur et à mesure de l'évolution du service. Nous publions la nouvelle version sur cette page et, pour les changements importants, nous vous en informons dans le produit ou par e-mail avant leur entrée en vigueur. Continuer à utiliser le service après un changement vaut acceptation des conditions mises à jour.",
        ],
      },
      {
        id: "contact",
        title: "Contact",
        paragraphs: [`Questions sur les présentes conditions : ${LEGAL_CONTACT_EMAIL}.`],
      },
    ],
  },
};
