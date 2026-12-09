/* St. Mary's Syro Malabar Catholic Church — Multi-Ward Carol Configuration
 * ZERO hardcoded access codes, admin codes, or family PII in frontend code.
 * Set SUPABASE_URL and SUPABASE_ANON_KEY below (or configure via the in-app Setup modal).
 */

window.CAROL_APP_CONFIG = {
  churchName: "St. Mary's Syro Malabar Catholic Church",
  basePath: "/carol/",
  publicBaseUrl: "https://stmarys-hub.github.io/carol/",

  // Dedicated `stmarys-carol` Supabase Project URL and public Anon Key:
  SUPABASE_URL: "https://cdjspobojdzdzwucxhjx.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNkanNwb2JvamR6ZHp3dWN4aGp4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU0NDk0NTcsImV4cCI6MjExMTAyNTQ1N30.GeGH0tQoe5T7tYdKAIoOM351HT_lBC9NyX5cFUcsxb8",

  // Central 5-Ward Registry
  WARDS: {
    W1: { id: "W1", short: "Ward 1", patron: "St. Kuriakose Chavara", full: "Ward 1 – St. Kuriakose Chavara", defaultWaGroup: "Ward 1- St. Kuriakose Chavara" },
    W2: { id: "W2", short: "Ward 2", patron: "St. Alphonsa",          full: "Ward 2 – St. Alphonsa",          defaultWaGroup: "Ward 2- St. Alphonsa" },
    W3: { id: "W3", short: "Ward 3", patron: "St. Mother Teresa",     full: "Ward 3 – St. Mother Teresa",     defaultWaGroup: "Ward 3- St. Mother Teresa" },
    W4: { id: "W4", short: "Ward 4", patron: "Blessed Kunjachan",     full: "Ward 4 – Blessed Kunjachan",     defaultWaGroup: "Ward 4- Blessed Kunjachan" },
    W5: { id: "W5", short: "Ward 5", patron: "St. Michael",           full: "Ward 5 – St. Michael",           defaultWaGroup: "Ward 5- St. Michael" }
  },

  // Standard public-domain carol lyrics (non-PII defaults available offline for all wards)
  DEFAULT_SONGS: [
    {
      id: "builtin-joy",
      title: "Joy to the World",
      lang: "English",
      karaoke_audio_url: "",
      lyrics: `Joy to the world, the Lord is come!
Let earth receive her King;
Let every heart prepare Him room,
And Heaven and nature sing,
And Heaven and nature sing,
And Heaven, and Heaven, and nature sing.

Joy to the earth, the Savior reigns!
Let men their songs employ;
While fields and floods, rocks, hills, and plains
Repeat the sounding joy,
Repeat the sounding joy,
Repeat, repeat the sounding joy.`
    },
    {
      id: "builtin-silent",
      title: "Silent Night",
      lang: "English",
      karaoke_audio_url: "",
      lyrics: `Silent night, holy night,
All is calm, all is bright
Round yon virgin mother and Child.
Holy Infant, so tender and mild,
Sleep in heavenly peace,
Sleep in heavenly peace.

Silent night, holy night,
Shepherds quake at the sight;
Glories stream from heaven afar,
Heavenly hosts sing Alleluia!
Christ the Savior is born,
Christ the Savior is born!`
    },
    {
      id: "builtin-jingle",
      title: "Jingle Bells",
      lang: "English",
      karaoke_audio_url: "",
      lyrics: `Dashing through the snow
In a one-horse open sleigh,
O'er the fields we go,
Laughing all the way.
Bells on bobtails ring,
Making spirits bright,
What fun it is to ride and sing
A sleighing song tonight!

Chorus:
Jingle bells, jingle bells,
Jingle all the way!
Oh! what fun it is to ride
In a one-horse open sleigh, hey!`
    },
    {
      id: "builtin-ravanath",
      title: "രാവണത് നേരം പുൽകുടാണത് ഗേഹം",
      lang: "Malayalam",
      karaoke_audio_url: "",
      lyrics: `രാമായണ കാറ്റേ എൻ നീലാംബരി കാറ്റേ (അഭിമന്യു - 1991)
Parody Lyric: Joseph Manalel - 2026

രാവണത് നേരം പുൽകുടാണത് ഗേഹം (2)
കാലികൾ മേയുമീക്കൂടതിൽ മേരിതൻ സൂനുവായ് രാവതിൽ
കുഞ്ഞു തെന്നൽ ഉമ്മവെച്ചു ഉണ്ണിയേശു ഉറങ്ങിടുന്ന
രാവണത് നേരം പുൽകുടാണത് ഗേഹം (2)
ആട്ടിടയർ പാടിടും ഹല്ലെലുയ്യ ഗീതികൾ
മോദമായി അണഞ്ഞവർ മഞ്ഞുമൂടും ശാലയിൽ

നാഥാ, യേശു നാഥാ - നീ ഞങ്ങൾക്കെന്നും അഭയം
തൂകൂ പ്രഭ തൂകൂ നിൻ സ്നേഹം മണ്ണിൽ പൊഴിയൂ (2)
വാനിൽ താരങ്ങൾ മിന്നി തെളിഞ്ഞു / മണ്ണിൽ ദീപങ്ങൾ എങ്ങും നിറഞ്ഞു
പുലരികൾ നെയ്യുമീ സന്ധ്യയിൽ / പുണ്യങ്ങൾ പെയ്യുമീ വേളയിൽ
പാപമോചനത്തിനായി മണ്ണിതിൽ പിറന്നു വീണ
രാവണത് നേരം പുൽകുടാണത് ഗേഹം (2)

മഞ്ഞിൽ പുതു മഞ്ഞിൽ ഈ മണ്ണിൽ ശാന്തി നിറയാൻ..
ദൂരെ പുൽകുടിലിൽ നിറ ദീപം അഴകായ് തെളിഞ്ഞു. (2)
വിണ്ണിൽ ദൂതന്മാർ പാടി സ്തുതിച്ചു മണ്ണിൽ വീഥികൾ അലങ്കരിച്ചു
മകരത്തിൻ കുളിരുള്ള ഇളംകാറ്റേ നക്ഷത്രം തൂക്കാനായ് വന്നാട്ടെ
ദൈവത്തിൻ കുഞ്ഞാടായി ലോകത്തിന് രക്ഷകനായി
രാവണത് നേരം പുൽകുടാണത് ഗേഹം (2)
രാവണത് കാലികൾ മേയുമീക്കൂടതിൽ
മേരിതൻ സൂനുവായ് രാവതിൽ
കുഞ്ഞു തെന്നൽ ഉമ്മവെച്ചു ഉണ്ണിയേശു ഉറങ്ങിടുന്ന
രാവണത് നേരം പുൽകുടാണത് ഗേഹം രാവണത് നേരം പുൽകുടാണത് ഗേഹം`
    },
    {
      id: "builtin-wish",
      title: "We Wish You",
      lang: "English",
      karaoke_audio_url: "",
      lyrics: `We wish you a Merry Christmas,
We wish you a Merry Christmas,
We wish you a Merry Christmas,
And a Happy New Year!

Good tidings we bring
To you and your kin;
Good tidings for Christmas
And a Happy New Year!`
    }
  ],

  // Ward-specific songbook additions (only loaded for the matching ward ID; other wards untouched)
  WARD_DEFAULT_SONGS: {
    W2: [
      {
        id: "builtin-w2-k1",
        title: "Kids Song 1 – Jingle Bells",
        lang: "English",
        karaoke_audio_url: "",
        lyrics: `Dashing through the snow
In a one horse open sleigh
O'er the fields we go
Laughing all the way
Bells on bob tails ring
Making spirits bright
What fun it is to laugh and sing
A sleighing song tonight

Oh, jingle bells, jingle bells
Jingle all the way
Oh, what fun it is to ride
In a one horse open sleigh
Jingle bells, jingle bells
Jingle all the way
Oh, what fun it is to ride
In a one horse open sleigh

A day or two ago
I thought I'd take a ride
And soon Miss Fanny Bright
Was seated by my side
The horse was lean and lank
Misfortune seemed his lot
He got into a drifted bank
And we, we got upsot

Oh, jingle bells, jingle bells
Jingle all the way
Oh, what fun it is to ride
In a one horse open sleigh
Jingle bells, jingle bells
Jingle all the way
Oh, what fun it is to ride
In a one horse open sleigh yeah`
      },
      {
        id: "builtin-w2-k2",
        title: "Kids Song 2 – Deck The Hall",
        lang: "English",
        karaoke_audio_url: "",
        lyrics: `Deck the hall with boughs of holly
Fa la la la la, la la la la
'Tis the season to be jolly
Fa la la la la, la la la la
Don we now our gay apparel
Fa la la, la la la, la la la
Troll the ancient yuletide carol
Fa la la la la, la la la la

See the blazing yule before us
Fa la la la la, la la la la
Strike the harp and join the chorus
Fa la la la la, la la la la
Follow me in merry measure
Fa la la, la la la, la la la
While I tell of yuletide treasure
Fa la la la la, la la la la

Fast away the old year passes
Fa la la la la, la la la la
Hail the new, ye lads and lasses
Fa la la la la, la la la la
Sing we joyous, all together
Fa la la, la la la, la la la
Heedless of the wind and weather
Fa la la la la, la la la la`
      },
      {
        id: "builtin-w2-k3",
        title: "Kids Song 3 – Silent Night",
        lang: "English",
        karaoke_audio_url: "",
        lyrics: `Silent night, holy night
All is calm, all is bright
Round yon virgin, mother and child
Holy infant so tender and mild
Sleep in heavenly peace
Sleep in heavenly peace

Silent night, holy night
Shepherds quake at the sight
Glories stream from heaven afar
Heav'nly hosts sing Alleluia
Christ the savior is born
Christ the savior is born

Silent night, holy night
Son of God, love's pure light
Radiant beams from thy holy face
With the dawn of redeeming grace
Jesus Lord, at thy birth
Jesus Lord, at thy birth`
      },
      {
        id: "builtin-w2-k4",
        title: "Kids Song 4 – Santa Claus is Coming to Town",
        lang: "English",
        karaoke_audio_url: "",
        lyrics: `You better watch out
You better not cry
Better not pout
I'm telling you why
Santa Claus is coming to town
He's making a list
And checking it twice;
He's gonna find out Who's naughty and nice
Santa Claus is coming to town
He sees you when you're sleeping
He knows when you're awake
He knows if you've been bad or good
So be good for goodness sake!
Oh! You better watch out!
You better not cry
Better not pout
I'm telling you why
Santa Claus is coming to town
Santa Claus is coming to town`
      },
      {
        id: "builtin-w2-k5",
        title: "Kids Song 5 – Rudolph the red nosed reindeer",
        lang: "English",
        karaoke_audio_url: "",
        lyrics: `Rudolph, the red-nosed reindeer
had a very shiny nose.
And if you ever saw him,
you would even say it glows.

All of the other reindeer
used to laugh and call him names.
They never let poor Rudolph
join in any reindeer games.

Then one foggy Christmas Eve,
Santa came to say,
"Rudolph, with your nose so bright,
won't you guide my sleigh tonight?"

Then all the reindeer loved him
as they shouted out with glee,
"Rudolph, the red-nosed reindeer,
you'll go down in history!"`
      },
      {
        id: "builtin-w2-a1",
        title: "Adult Song 1",
        lang: "Malayalam",
        karaoke_audio_url: "",
        lyrics: `ദൈവം പിറക്കുന്നു മനുഷ്യനായി ബത്ലെഹേമിൽ
മഞ്ഞുപെയ്യുന്ന മലമടക്കിൽ..
ഹല്ലേലൂയാ..ഹല്ലേലൂയാ1

മണ്ണിലും വിണ്ണിലും മന്ദഹാസം പെയ്യും
മധുരമനോഹരഗാനം..
ഹല്ലേലൂയാ..ഹല്ലേലൂയാ... (ദൈവം പിറക്കുന്നു..)

പാതിരാവിൽ മഞ്ഞേറ്റീറനായ്..
പാരിന്റെ നാഥൻ പിറക്കുകയായ് (2)
പാടിയാർക്കൂ വീണമിട്ടൂ..
ദൈവത്തിൻ ദാസരെ ഒന്നു ചേരൂ (2) (ദൈവം പിറക്കുന്നു..)`
      },
      {
        id: "builtin-w2-a2",
        title: "Adult Song 2",
        lang: "Malayalam",
        karaoke_audio_url: "",
        lyrics: `ശാന്ത രാത്രി തിരു രാത്രി
പുൽകൂടിലിൽ പൂത്തൊരു രാത്രി..
വിണ്ണിലെ താരക ദൂതരിറങ്ങിയ
മണ്ണിൻ സമാധാന രാത്രി..

ഉണ്ണി പിറന്നൂ ഉണ്ണിയേശു പിറന്നൂ (3) (ശാന്ത..)

ദാവീദിൻ പട്ടണം പോലെ
പാതകൾ നമ്മളലകരിച്ചു .(2)
വീഞ്ഞു പകരുന്ന മണ്ണിൽ നിന്നും
വീണ്ടും മനസ്സുകൾ പാടി (ഉണ്ണി പിറന്നൂ..)`
      },
      {
        id: "builtin-w2-a3",
        title: "Adult Song 3",
        lang: "Malayalam",
        karaoke_audio_url: "",
        lyrics: `യേശു രാജൻ പിറന്നല്ലോ
ഇന്ന് നമുക്കായി
കന്യകയിൽ സൂനുവായി
ബെത്ലെഹേമിൽ .....(2)

പാടാം പാടാം ആർതുപാടിടാം
പാടാം പാടാം ആർതുപാടിടാം

ധൂതഗണം ചെർന്നുപാടി ഹല്ലേലൂയാ
ആട്ടിടയർ യാത്ര യായി ബെത്ലെഹേമിൽ -(2)

പാടാം പാടാം ആർതുപാടിടാം
പാടാം പാടാം ആർതുപാടിടാം

ഉന്നതത്തിൽ ദൈവത്തിനു മഹത്വം പാടാം
അത്യുത്ഭുതം ലോകത്തെങ്ങും സമാധാനമേ - (2)

പാടാം പാടാം ആർതുപാടിടാം
പാടാം പാടാം ആർതുപാടിടാം`
      },
      {
        id: "builtin-w2-a4",
        title: "Adult Song 4",
        lang: "Malayalam",
        karaoke_audio_url: "",
        lyrics: `ബെത്ലെഹേം പുരിയിലായ് വന്നു പിറന്നൂ യേശു
ലോക പാപം നീക്കുവാനായ് പാരിതിൽ മനുജനായ്
വന്നല്ലോ ഈ രാവിൽ നാഥൻ
മറിയത്തിൻ മകനായി മന്നിൽ (2)
പോയിടാം കൂട്ടരേ സ്വർലോക നാഥന്റെ
ജനനത്തെ ലോകമെങ്ങും ഘോഷിച്ചിടാം (2)

തപ്പു താള മേളമൊടെ ഒത്തുചേർന്നു പാടിടാം
സ്വർഗ്ഗ നാഥൻ ഭൂവിൽ വന്ന സുദിനം
ആർത്തു പാടി ഘോഷിച്ചിടാം.....
ഇന്നു ആർത്തു പാടി ഘോഷിച്ചിടാം (2)

രാജാധി രാജാവാം ശ്രീയേശു നാഥന്റെ
തൃപ്പാദം കുമ്പിട്ടിടാം (2)
ആമോദരായിന്നു ആനന്ദ ഗീതികളാൽ
സമ്മോദം വാഴ്ത്തിപ്പാടാം (2)
(പോയിടാം കൂട്ടരേ.........)`
      },
      {
        id: "builtin-w2-a5",
        title: "Adult Song 5",
        lang: "Malayalam",
        karaoke_audio_url: "",
        lyrics: `രാജാവിൻ രാജവെഴുന്നള്ളുന്നു
ദേവന്റെ ദേവൻ എഴുന്നള്ളുന്നു
മലർവീധി ഒരുക്കി മാലാഖമാർ
പുല്മെത്ത വിരിച്ചു ഇടയന്മാർ

ഹല്ലേലൂയാ..ഹല്ലേലൂയാ. 3

കന്യ മറിയത്തിൻ പുണ്യപുത്രൻ
കൈവല്യ രൂപനായ് അവതരിച്ചു
കാലിതോഴുത്തിലെ കൂരിരുട്ടിൽ
കാലത്തിന് സ്വപ്നം തിളങ്ങിയല്ലോ  2
(രാജാവിൻ....)`
      },
      {
        id: "builtin-w2-a6",
        title: "Adult Song 6",
        lang: "Malayalam",
        karaoke_audio_url: "",
        lyrics: `പുൽക്കൂടിലിൽ കൽത്തൊട്ടിയിൽ
മറിയത്തിൻ പൊൻമകനായി
പണ്ടൊരു നാൾ ദൈവസുതൻ
പിറന്നതിൻ ഓർമ്മ ദിനം (2)

പോരൂ മണ്ണിലെ ഇടയന്മാരെ
പാടൂ വിണ്ണിലെ മാലാഖകളേ (2)
പാടൂ തംബുരുവും
കിന്നരവും താളവുമായ് (പുൽക്കൂടിലിൽ...)`
      },
      {
        id: "builtin-w2-a7",
        title: "Adult Song 7",
        lang: "Malayalam",
        karaoke_audio_url: "",
        lyrics: `ജിൽ ജിൽ ജിൽ, ജിൽ ജിൽ ജിൽ തുമ്പികളെ
ലില്ലി പൂവിനും അല്ലി പൂവിനും ഇന്ന് പിറന്നാള്

മാനത്തിന്റെ കുടകീഴിൽ
താനെ പൂക്കണ പൂന്തോപ്പിൽ
പൂക്കൾ ചിരിക്കുന്നു പൂക്കുയിൽ പാടുന്നു
ഭൂമി നമുക്കൊരു പൂന്തൊട്ടിൽ 2
Merry Christmas 3`
      },
      {
        id: "builtin-w2-a8",
        title: "Adult Song 8",
        lang: "Malayalam",
        karaoke_audio_url: "",
        lyrics: `തത്ത മൈനകൾ കുയിലുകൾ ആകാശത്ത്
ഒത്താടിപ്പാടിടുന്നു ജയമോടെ

സംസം സംഭ്രമി അങ്ങുമിങ്ങും തിക്കളായി 2
യേശുരാജൻ പുൽകൂട്ടിൽ പിറന്നലോ
പിറന്നാലോ ഉണ്ണിയേശു പിറന്നേ 2
താരക കൊടിയായി പിറന്നലോ .. 2`
      }
    ]
  }
};

window.getSupabaseCredentials = function () {
  const cfg = window.CAROL_APP_CONFIG;
  const savedUrl = localStorage.getItem("carol_sb_url") || "";
  const savedKey = localStorage.getItem("carol_sb_anon_key") || "";
  return {
    url: (cfg.SUPABASE_URL || savedUrl).trim().replace(/\/+$/, ""),
    anonKey: (cfg.SUPABASE_ANON_KEY || savedKey).trim()
  };
};
