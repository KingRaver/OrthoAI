# Word lists for the privacy check

Both files are plain text, one lowercase word per line. They are data for `app/lib/lessons/wordLists.ts`; the loop may not change them (specs/PRIVATE_LEARNING.md section 8.1).

- `names.txt`: first and last names from the Faker package's person providers for its locales (MIT licence), keeping words of three or more letters, lowercased. Generated on 2026-12-07 in a throwaway virtual environment. Used by layer L2 to flag a capitalised word that is a known name. Many names are also ordinary words ("early", "hill"), so the layer refuses some clean text; M25 measured that, and the check fails closed.
- `english-words.txt`: lowercase alphabetic words from the macOS dictionary `/usr/share/dict/words` (Webster's Second International, 1934), copied on 2026-12-07. Used by layer L4 as part of the vocabulary, with the words in the app's published records and the benchmark cases, so that real medical and ordinary words are not refused as rare.
