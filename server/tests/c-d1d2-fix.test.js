// C/D1D2 audit-fix pins: stream handler placement (both chat routes,
// e2e over HTTP), preview-filter keyword-prefix splits at every offset,
// agent stop checks before tool batch / per call + continuation
// signal/onDelta, internal mega/hyper visibility, prompt-slimming
// reachability for every AGENT_TOOL_NAMES entry, maintenance scheduler
// starvation past refused agreements. Money OFF.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import Database from "better-sqlite3";
import registerChatRoutes from "../routes/chat.js";
import { mountChatAgentStream } from "../routes/chat-agent-stream.js";
import { createPreviewFilter, stripPreviewSecrets } from "../lib/chat/preview-filter.js";
import { runAgentLoop, AGENT_TOOL_NAMES, selectToolSchemaBlock } from "../lib/chat-agent.js";
import { isHiddenSystemDtu } from "../lib/system-dtu-visibility.js";
import { isSearchHiddenDtu } from "../lib/dtu-search-hits.js";
import {
  createOrgAccount, createQuote, runMaintenanceRolloverCycle,
} from "../economy/commercial-invoicing.js";

// ── preview filter: partial keyword prefix splits at every offset ──
describe("preview filter split-at-every-offset", () => {
  // Escaped-quote delimiters past the old 15-backslash bound.
  const esc16 = `${"\\".repeat(16)}"`;
  const esc31 = `${"\\".repeat(31)}"`;
  const esc16s = `${"\\".repeat(16)}'`;
  const embedded16 = `${"\\".repeat(33)}"`;
  const cases = [
    ["the api_key=supersecretvalue9 ok", "supersecretvalue9"],
    ["the access_token: tokvalue123456 ok", "tokvalue123456"],
    ["my password=hunter2hunter2 ok", "hunter2hunter2"],
    ["the secret = shhhvalue999 ok", "shhhvalue999"],
    ["auth Bearer abcDEF123456.ghi ok", "abcDEF123456"],
    ["auth bearer abcDEF123456.ghi ok", "abcDEF123456"],
    ["auth BEARER abcDEF123456.ghi ok", "abcDEF123456"],
    ["auth BeArEr abcDEF123456.ghi ok", "abcDEF123456"],
    ['the api_key="quoted secret value 99" ok', "value 99"],
    ["the password='single quoted pass 77' ok", "pass 77"],
    ['auth bearer "quoted bearer token 55" ok', "quoted bearer"],
    ['the secret = "spaced secret value 33" ok', "value 33"],
    ['cfg {"api_key": "alpha bravo 99"} ok', "alpha bravo"],
    ["cfg {'password': 'hunter bravo 77'} ok", "hunter bravo"],
    ['cfg {"secret":"shhh bravo 33"} ok', "shhh bravo"],
    ['cfg {"access_token": "tok bravo 55"} ok', "tok bravo"],
    ['cfg {"api_key": unquotedbravo99} ok', "unquotedbravo99"],
    ['cfg "api-key" = "dash bravo 44" ok', "dash bravo"],
    ['cfg "apikey": "plain bravo 22" ok', "plain bravo"],
    ["cfg {`secret`: `tickkey bravo 11`} ok", "bravo 11"],
    ['cfg {"bearer": "dict bravo 12"} ok', "dict bravo"],
    ["auth Bearer abcDEF123456+xyzbravo/789== ok", "xyzbravo"],
    ["auth bearer ab+cd/ef== ok", "cd/ef"],
    ["auth BEARER +/abcDEF123456== ok", "abcDEF123456"],
    ["the api_key=`tick bravo value 42` ok", "bravo value"],
    ["the password=`single tick 77` ok", "tick 77"],
    ["auth Bearer `bearer tick 55` ok", "tick 55"],
    ["the secret = `spaced tick 33` ok", "tick 33"],
    ['cfg {"api_key": `json tick 66`} ok', "tick 66"],
    ["the api_key=```fence bravo 88``` ok", "bravo 88"],
    ["the api_key=``double bravo 99`` ok", "bravo 99"],
    ["auth Bearer abc~def123456 ok", "def123456"],
    // extended bounded keyword list (snake / hyphen / camel forms)
    ["cfg refresh_token=refreshbravo99 ok", "refreshbravo99"],
    ['cfg refresh-token: "refresh dash bravo 11" ok', "dash bravo"],
    ["cfg client_secret=clientbravo99 ok", "clientbravo99"],
    ['cfg clientSecret: "client camel bravo 22" ok', "camel bravo"],
    ["cfg private_key=privatebravo99 ok", "privatebravo99"],
    ['cfg privateKey: "private camel bravo 33" ok', "camel bravo"],
    ["cfg secret_key=secretkeybravo99 ok", "secretkeybravo99"],
    ['cfg secretKey: "secret camel bravo 44" ok', "camel bravo"],
    ["cfg refreshToken=refreshcamelbravo99 ok", "refreshcamelbravo99"],
    ["cfg token=tokenbravo99 ok", "tokenbravo99"],
    ['cfg {"token": "dict token bravo 55"} ok', "token bravo"],
    ["Authorization: authbravo99 ok", "authbravo99"],
    ["Authorization: Bearer bearerbravo99 ok", "bearerbravo99"],
    ["Authorization: Basic basicbravo99 ok", "basicbravo99"],
    ['Authorization: Bearer "quoted auth bravo 66" ok', "auth bravo"],
    ["cfg passwd=passwdbravo99 ok", "passwdbravo99"],
    ["cfg api_secret=apisecretbravo99 ok", "apisecretbravo99"],
    ["cfg auth_token=authtokenbravo99 ok", "authtokenbravo99"],
    ["cfg session_token=sessionbravo99 ok", "sessionbravo99"],
    ["cfg id_token=idtokenbravo99 ok", "idtokenbravo99"],
    ["cfg encryption_key=encryptionbravo99 ok", "encryptionbravo99"],
    ["cfg signing_key=signingbravo99 ok", "signingbravo99"],
    ["cfg webhook_secret=webhookbravo99 ok", "webhookbravo99"],
    ['cfg passphrase: "phrase bravo 77" ok', "phrase bravo"],
    ["cfg credentials=credentialsbravo99 ok", "credentialsbravo99"],
    ["cfg pwd=pwdbravo99 ok", "pwdbravo99"],
    ["cfg apiKey=apicamelbravo99 ok", "apicamelbravo99"],
    ["cfg accessToken=accesscamelbravo99 ok", "accesscamelbravo99"],
    ["cfg ACME_API_KEY=envbravo99 ok", "envbravo99"],
    // separators => / := (and ==)
    ["cfg api_key => arrowbravo99 ok", "arrowbravo99"],
    ['cfg api_key=>"arrow quoted bravo 11" ok', "arrow quoted"],
    ["cfg api_key := walrusbravo99 ok", "walrusbravo99"],
    ['cfg refresh_token := "walrus refresh bravo 22" ok', "walrus refresh"],
    ["cfg token == equalbravo99 ok", "equalbravo99"],
    // key quoted with backtick runs
    ["cfg {``api_key``: ``tickrun bravo 11``} ok", "tickrun bravo"],
    ['cfg {```api_key```: "fencekey bravo 22"} ok', "fencekey bravo"],
    ["cfg {``refresh_token`` => ``tick arrow bravo 33``} ok", "tick arrow"],
    // escaped-quote JSON: optional backslash before key/value quotes
    [String.raw`cfg {\"api_key\": \"escaped bravo 44\"} ok`, "escaped bravo"],
    [String.raw`cfg {\"refresh_token\":\"escapedtight bravo 55\"} ok`, "escapedtight bravo"],
    [String.raw`cfg {"api_key": \"mixed bravo 66\"} ok`, "mixed bravo"],
    [String.raw`cfg {\"api_key\": "mixedkey bravo 77"} ok`, "mixedkey bravo"],
    [String.raw`cfg {\"api_key\": \"alpha \\\"bravo\\\" 88\"} ok`, "bravo"],
    [String.raw`cfg {\"authorization\": \"Bearer authesc bravo 99\"} ok`, "authesc bravo"],
    // compound keys: keyword as a segment / camel word inside a longer
    // identifier (prefix and/or suffix segments), secretary stays clean
    ["cfg AWS_SECRET_ACCESS_KEY=awsbravo99 ok", "awsbravo99"],
    ["cfg api_key_value=valuebravo99 ok", "valuebravo99"],
    ["cfg API_KEY_2=twobravo99 ok", "twobravo99"],
    ["cfg dbPassword=dbbravo99 ok", "dbbravo99"],
    ['cfg jwtSecret: "jwt bravo 11" ok', "jwt bravo"],
    ["cfg myApiKey=mybravo99 ok", "mybravo99"],
    ['cfg {"AWS_SECRET_ACCESS_KEY": "aws dict bravo 22"} ok', "aws dict bravo"],
    ["cfg {'dbPassword': 'db dict bravo 33'} ok", "db dict bravo"],
    ['cfg {"myApiKey": "my dict bravo 44"} ok', "my dict bravo"],
    ["cfg apiKeyValue=camelvaluebravo99 ok", "camelvaluebravo99"],
    ["cfg passwordHash=hashbravo99 ok", "hashbravo99"],
    ["cfg secretAccessKey=secretaccessbravo99 ok", "secretaccessbravo99"],
    ["cfg access_key=accesskeybravo99 ok", "accesskeybravo99"],
    ["cfg myAccessKey=myaccessbravo99 ok", "myaccessbravo99"],
    ["cfg DBPassword=dbupperbravo99 ok", "dbupperbravo99"],
    // backtick runs of 4+, padded with spaces inside the run
    ["cfg {````api_key````: ````tick4 bravo 11````} ok", "tick4 bravo"],
    ["cfg api_key=`````tick5 bravo 22````` ok", "tick5 bravo"],
    ['cfg {```` api_key ````: "paddedkey bravo 33"} ok', "paddedkey bravo"],
    ["cfg api_key=```` padded value bravo 44 ```` ok", "padded value bravo"],
    ["cfg {`` api_key ``: `` padded double bravo 55 ``} ok", "padded double bravo"],
    ["auth Bearer ````bearer tick4 bravo 66```` ok", "bearer tick4 bravo"],
    // separators === / :: / : = / -> and CLI flag + space
    ["cfg api_key===triplebravo99 ok", "triplebravo99"],
    ['cfg api_key==="triple quoted bravo 11" ok', "triple quoted bravo"],
    ["cfg api_key::doublecolonbravo99 ok", "doublecolonbravo99"],
    ['cfg api_key::"dc quoted bravo 22" ok', "dc quoted bravo"],
    ['cfg api_key = = "spaced equal bravo 66" ok', "spaced equal bravo"],
    ['cfg api_key:::"triple colon bravo 77" ok', "triple colon bravo"],
    ["cfg api_key: =colonequalbravo99 ok", "colonequalbravo99"],
    ['cfg api_key: ="ce quoted bravo 33" ok', "ce quoted bravo"],
    ["cfg api_key -> arrowbravo99 ok", "arrowbravo99"],
    ['cfg api_key->"arrow quoted bravo 44" ok', "arrow quoted bravo"],
    ['cfg refresh_token -> "refresh arrow bravo 55" ok', "refresh arrow bravo"],
    ["run --api-key clibravo99 ok", "clibravo99"],
    ['run --api-key "cli quoted bravo 11" ok', "cli quoted bravo"],
    ["run --password huntercli99 ok", "huntercli99"],
    ["run --aws-secret-access-key awscli99 ok", "awscli99"],
    ["run --db-password dbcli99 ok", "dbcli99"],
    ["run --myApiKey mycli99 ok", "mycli99"],
    ["run --api_key_value valuecli99 ok", "valuecli99"],
    ["run -api-key singlecli99 ok", "singlecli99"],
    ["run --token Bearer bearercli99 ok", "bearercli99"],
    // escaped JSON deeper levels + escaped single quote
    [String.raw`cfg {\\\"api_key\\\": \\\"level2 bravo 11\\\"} ok`, "level2 bravo"],
    [String.raw`cfg {\\\\\\\"api_key\\\\\\\": \\\\\\\"level3 bravo 22\\\\\\\"} ok`, "level3 bravo"],
    [String.raw`cfg {\\\"api_key\\\": \\\"alpha \\\\\\\"bravo\\\\\\\" 33\\\"} ok`, "bravo"],
    [String.raw`cfg {\'api_key\': \'single esc bravo 44\'} ok`, "single esc bravo"],
    [String.raw`cfg api_key: \'esc single bravo 55\' ok`, "esc single bravo"],
    [String.raw`cfg {\\\'api_key\\\': \\\'deep single bravo 66\\\'} ok`, "deep single bravo"],
    [String.raw`cfg {\"api_key\": \"a \\\\\"} ok`, "a "],
    // fully-glued keys: keyword at the end of a glued word
    // (PGPASSWORD / DBPASSWORD shape), secretary stays clean below
    ["cfg PGPASSWORD=pgbravo99 ok", "pgbravo99"],
    ["cfg DBPASSWORD=dbgluedbravo99 ok", "dbgluedbravo99"],
    ["cfg dbpassword=dblowerbravo99 ok", "dblowerbravo99"],
    ["cfg mypassword=mygluedbravo99 ok", "mygluedbravo99"],
    ["cfg userpassword=userbravo99 ok", "userbravo99"],
    ["cfg mysqlpassword: mysqlbravo99 ok", "mysqlbravo99"],
    ["cfg jwtsecret=jwtgluedbravo99 ok", "jwtgluedbravo99"],
    ["cfg mysecret=mysecretbravo99 ok", "mysecretbravo99"],
    ["cfg mytoken=mytokenbravo99 ok", "mytokenbravo99"],
    ["cfg dbpasswd=dbpasswdbravo99 ok", "dbpasswdbravo99"],
    ["cfg mypassphrase=myphrasebravo99 ok", "myphrasebravo99"],
    ["cfg mycredentials=mycredbravo99 ok", "mycredbravo99"],
    ["cfg oauth2token=oauthbravo99 ok", "oauthbravo99"],
    ["cfg AWS_PGPASSWORD=awspgbravo99 ok", "awspgbravo99"],
    // fully-glued known suffixes: passwordhash / tokenvalue shape
    ["cfg passwordhash=hashgluedbravo99 ok", "hashgluedbravo99"],
    ["cfg tokenvalue=valuegluedbravo99 ok", "valuegluedbravo99"],
    ["cfg secretvalue=secretvaluebravo99 ok", "secretvaluebravo99"],
    ["cfg passwordvalue=passvaluebravo99 ok", "passvaluebravo99"],
    ["cfg apikeyvalue=apivaluebravo99 ok", "apivaluebravo99"],
    ["cfg secrethash=secrethashbravo99 ok", "secrethashbravo99"],
    ["cfg tokenhash=tokenhashbravo99 ok", "tokenhashbravo99"],
    ["cfg credentialvalue=credvaluebravo99 ok", "credvaluebravo99"],
    ["cfg passwordhashvalue=hashvaluebravo99 ok", "hashvaluebravo99"],
    ["cfg tokenvalues=valuesbravo99 ok", "valuesbravo99"],
    ["cfg passwordhashes=hashesbravo99 ok", "hashesbravo99"],
    ["cfg secretcode=codebravo99 ok", "codebravo99"],
    ["cfg privatekeyvalue=privvaluebravo99 ok", "privvaluebravo99"],
    ["cfg bearertoken=bearertokenbravo99 ok", "bearertokenbravo99"],
    ["cfg mypasswordhash=myhashbravo99 ok", "myhashbravo99"],
    // dotted keys: dot joins keyword parts, prefix and suffix segments
    ["cfg api.key=dotbravo99 ok", "dotbravo99"],
    ["cfg private.key=privdotbravo99 ok", "privdotbravo99"],
    ["cfg refresh.token=refreshdotbravo99 ok", "refreshdotbravo99"],
    ["cfg client.secret=clientdotbravo99 ok", "clientdotbravo99"],
    ["cfg secret.key=secretdotbravo99 ok", "secretdotbravo99"],
    ["cfg access.key=accessdotbravo99 ok", "accessdotbravo99"],
    ["cfg config.api.key=configdotbravo99 ok", "configdotbravo99"],
    ["cfg api_key.value=dotvaluebravo99 ok", "dotvaluebravo99"],
    ["cfg password.hash=dothashbravo99 ok", "dothashbravo99"],
    ["cfg api.keyvalue=dotkeyvaluebravo99 ok", "dotkeyvaluebravo99"],
    ["cfg myapi.key=myapidotbravo99 ok", "myapidotbravo99"],
    ["cfg config.mypassword=configmybravo99 ok", "configmybravo99"],
    ['cfg {"api.key": "dot dict bravo 11"} ok', "dot dict bravo"],
    ["cfg {'private.key': 'priv dict bravo 22'} ok", "priv dict bravo"],
    // dotted / glued / known-suffix CLI flags (space separator)
    ["run --api.key clidotbravo99 ok", "clidotbravo99"],
    ["run --private.key cliprivbravo99 ok", "cliprivbravo99"],
    ["run --db.password clidbbravo99 ok", "clidbbravo99"],
    ["run --config.api.key cliconfigbravo99 ok", "cliconfigbravo99"],
    ["run --api_key.value clivaluebravo99 ok", "clivaluebravo99"],
    ["run --PGPASSWORD clipgbravo99 ok", "clipgbravo99"],
    ["run --passwordhash clihashbravo99 ok", "clihashbravo99"],
    ["run --tokenvalue clitokenvaluebravo99 ok", "clitokenvaluebravo99"],
    ["run --mypassword climybravo99 ok", "climybravo99"],
    ['run --api.key "cli dot quoted bravo 11" ok', "cli dot quoted bravo"],
    ["run -api.key clisinglebravo99 ok", "clisinglebravo99"],
    // backtick padding: multi-space / tab / newline, key and value
    ["cfg {````  api_key  ````: padkeybravo99} ok", "padkeybravo99"],
    ["cfg {````\t\tapi_key\t\t````: padtabbravo99} ok", "padtabbravo99"],
    ["cfg {````\n\n api_key \n\n````: padnlbravo99} ok", "padnlbravo99"],
    ["cfg api_key=````  padded bravo 44  ```` ok", "padded bravo 44"],
    ["cfg api_key=````\t\tpadded tab bravo 55\t\t```` ok", "padded tab bravo"],
    ["cfg api_key=````\n\n padded nl bravo 66 \n\n```` ok", "padded nl bravo"],
    ["auth Bearer ````\n bearer pad bravo 77 \n```` ok", "bearer pad bravo"],
    ["cfg {``\n api.key \n``: paddotbravo99} ok", "paddotbravo99"],
    // escaped nesting extended past 15 backslashes (unbounded run)
    [`cfg {${esc16}api_key${esc16}: ${esc16}level16 bravo 11${esc16}} ok`,
      "level16 bravo"],
    [`cfg {${esc31}api_key${esc31}: ${esc31}level31 bravo 22${esc31}} ok`,
      "level31 bravo"],
    [`cfg {${esc16}api_key${esc16}: ${esc16}alpha ${embedded16}bravo${embedded16} 33${esc16}} ok`,
      "bravo"],
    [`cfg {${esc16s}api_key${esc16s}: ${esc16s}single16 bravo 44${esc16s}} ok`,
      "single16 bravo"],
    [`cfg {${esc16}api_key${esc16}: keyonly16bravo99} ok`, "keyonly16bravo99"],
    // a secret VALUE that itself looks like a glued/dotted key must
    // not be held as a new key, splitting it from its assignment
    ["cfg api_key=passwordhash ok", "passwordhash"],
    ["cfg api_key=mypassword ok", "mypassword"],
    ["cfg api_key=api.key ok", "api.key"],
    ["cfg secret=tokenvalue ok", "tokenvalue"],
    ["auth Bearer passwordhash ok", "passwordhash"],
    ["run --api-key passwordhash ok", "passwordhash"],
    ['cfg api_key="passwordhash bravo 99" ok', "passwordhash bravo"],
    ["Authorization: Bearer tokenvalue ok", "tokenvalue"],
    // a keyword word MID quoted value: once the closing quote lands
    // the inner word parses as a fresh key + space + value tail, so
    // the hold must extend over the whole quoted value context, not
    // just the opening quote
    ['cfg api_key="alpha password bravo99" ok', "bravo99"],
    ['cfg api_key="alpha passwordhash bravo99" ok', "bravo99"],
    ["cfg api_key='alpha token bravo99' ok", "bravo99"],
    ["cfg api_key=`alpha secret bravo99` ok", "bravo99"],
    ["cfg api_key=``alpha api.key bravo99`` ok", "bravo99"],
    ["cfg api_key=```` alpha mypassword bravo99 ```` ok", "bravo99"],
    ['auth Bearer "alpha password bravo99" ok', "bravo99"],
    ['Authorization: Bearer "alpha tokenvalue bravo99" ok', "bravo99"],
    ['cfg {"api_key": "alpha password bravo99"} ok', "bravo99"],
    ['cfg {``api_key``: "alpha password bravo99"} ok', "bravo99"],
    [String.raw`cfg {\"api_key\": \"alpha password bravo99\"} ok`, "bravo99"],
    [String.raw`cfg {\\\"api_key\\\": \\\"alpha password bravo99\\\"} ok`, "bravo99"],
    ['run --api-key "alpha password bravo99" ok', "bravo99"],
    ['run --``api_key`` "alpha password bravo99" ok', "bravo99"],
    [String.raw`run --\"api_key\" \"alpha password bravo99\" ok`, "bravo99"],
    ['cfg api_key="alpha password" ok', "password"],
    ['cfg api_key="alpha password=bravo99" ok', "bravo99"],
    ['cfg password="alpha bravo password charlie99" ok', "charlie99"],
    ['cfg api_key="password alpha password bravo99" ok', "bravo99"],
    // CLI space + backtick-run / escaped quoted key + a value that
    // itself looks like a key: the closing key delimiter + space +
    // value parses as a quoted key, splitting the value from the flag
    ["run --``api_key`` passwordhash ok", "passwordhash"],
    ["run --```api_key``` tokenvalue ok", "tokenvalue"],
    ["run --````api_key```` mypassword ok", "mypassword"],
    ["run --`` api_key `` passwordhash ok", "passwordhash"],
    ["run --``api_key `` api.key ok", "api.key"],
    [String.raw`run --\"api_key\" passwordhash ok`, "passwordhash"],
    [String.raw`run --\'api_key\' tokenvalue ok`, "tokenvalue"],
    [String.raw`run --\\\"api_key\\\" passwordhash ok`, "passwordhash"],
    ["run --\\`api_key\\` passwordhash ok", "passwordhash"],
    ["run --``api_key`` Bearer passwordhash ok", "passwordhash"],
    [String.raw`run --\"api_key\" Bearer tokenvalue ok`, "tokenvalue"],
    ["run --``api_key`` `passwordhash bravo99` ok", "bravo99"],
    [String.raw`run --\"api_key\" \"passwordhash bravo99\" ok`, "bravo99"],
    ['run --``api_key`` "passwordhash bravo99" ok', "bravo99"],
    ["run --'api_key' `passwordhash bravo99` ok", "bravo99"],
    ['run --"api_key" `passwordhash bravo99` ok', "bravo99"],
    ["run --``api_key`` Bearer `passwordhash bravo99` ok", "bravo99"],
    [String.raw`run --\"api_key\" Bearer \"passwordhash bravo99\" ok`, "bravo99"],
    ["cfg api_key=Bearer `passwordhash bravo99` ok", "bravo99"],
    // whitespace between flag and key has parity with the glued flag:
    // -- api_key, tabs/newlines, and quoted keys after the whitespace
    ["run -- api_key clibravo99 ok", "clibravo99"],
    ["run --  api-key clibravo99 ok", "clibravo99"],
    ["run -\tapi_key clibravo99 ok", "clibravo99"],
    ["run --\napi_key clibravo99 ok", "clibravo99"],
    ["run --\t\n api_key passwordhash ok", "passwordhash"],
    ["run -- `api_key` clibravo99 ok", "clibravo99"],
    ["run -- ``api_key`` passwordhash ok", "passwordhash"],
    ['run -- "api_key" passwordhash ok', "passwordhash"],
    ["run -- 'api_key' tokenvalue ok", "tokenvalue"],
    [String.raw`run -- \"api_key\" passwordhash ok`, "passwordhash"],
    [String.raw`run -- \'api_key\' passwordhash ok`, "passwordhash"],
    ["run -- `` api_key `` passwordhash ok", "passwordhash"],
    ["run -- api.key clidotbravo99 ok", "clidotbravo99"],
    ["run -- passwordhash clihashbravo99 ok", "clihashbravo99"],
    ["run -- PGPASSWORD clipgbravo99 ok", "clipgbravo99"],
    ["run - api_key clisinglebravo99 ok", "clisinglebravo99"],
    ['run -- api_key "alpha password bravo99" ok', "bravo99"],
    ["run -- api_key `tick bravo99` ok", "bravo99"],
    ["key sk-1234567890abcdefXYZ ok", "1234567890abcdefXYZ"],
    ["key ghp_1234567890abcdefghij ok", "1234567890abcdefghij"],
    ["key xoxb-1234567890-abcdef ok", "1234567890-abcdef"],
    ['pre [TOOL_CALL: {"tool":"web_search","params":{"q":"x"}}] post', "web_search"],
  ];
  for (const [text, secret] of cases) {
    it(`no leak splitting "${text.slice(0, 24)}…" at any offset`, () => {
      for (let i = 0; i <= text.length; i++) {
        const out = [];
        const f = createPreviewFilter((t) => out.push(t));
        f.push(text.slice(0, i));
        f.push(text.slice(i));
        f.end();
        const joined = out.join("");
        assert.ok(!joined.includes(secret), `offset ${i}: ${joined}`);
        assert.ok(!joined.includes("TOOL_CALL"), `offset ${i}: ${joined}`);
      }
      // char-by-char too
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      for (const ch of text) f.push(ch);
      f.end();
      assert.ok(!out.join("").includes(secret), out.join(""));
    });
  }
  it("long secret value in one delta does not leak its tail", () => {
    const secret = "A".repeat(80);
    const out = [];
    const f = createPreviewFilter((t) => out.push(t));
    f.push(`key sk-${secret} done`);
    f.end();
    assert.ok(!out.join("").includes("AAAA"), out.join(""));
    assert.ok(out.join("").includes("done"), out.join(""));
  });
  it("quoted value is held until its closing quote arrives", () => {
    const out = [];
    const f = createPreviewFilter((t) => out.push(t));
    f.push('the api_key="abc def');
    assert.ok(!out.join("").includes("abc"), out.join(""));
    assert.ok(!out.join("").includes("def"), out.join(""));
    f.push(' ghi" rest of answer');
    f.end();
    assert.ok(!out.join("").includes("ghi"), out.join(""));
    assert.ok(out.join("").includes("rest of answer"), out.join(""));
  });
  it("stripPreviewSecrets redacts whole quoted values, any bearer case", () => {
    assert.equal(stripPreviewSecrets('api_key="a b c" ok'), "api_key=[redacted] ok");
    assert.equal(stripPreviewSecrets("password='a b c' ok"), "password=[redacted] ok");
    assert.equal(stripPreviewSecrets("auth bearer abcDEF123456 ok"),
      "auth Bearer [redacted] ok");
    assert.equal(stripPreviewSecrets('auth BEARER "a b c" ok'),
      "auth Bearer [redacted] ok");
    // unclosed quoted value at end of final text redacts to the end
    assert.equal(stripPreviewSecrets('api_key="a b c'), "api_key=[redacted]");
    // quoted-key JSON/dict shapes keep their key quoting + separator
    assert.equal(stripPreviewSecrets('{"api_key": "a b c"} ok'),
      '{"api_key": [redacted]} ok');
    assert.equal(stripPreviewSecrets("{'password': 'a b'} ok"),
      "{'password': [redacted]} ok");
    assert.equal(stripPreviewSecrets('{"bearer": "a b"} ok'),
      '{"bearer": [redacted]} ok');
    assert.equal(stripPreviewSecrets('{"api_key": "a b'),
      '{"api_key": [redacted]');
    // backtick-quoted values, single and fenced, closed or unclosed
    assert.equal(stripPreviewSecrets("api_key=`a b c` ok"), "api_key=[redacted] ok");
    assert.equal(stripPreviewSecrets("api_key=```a b``` ok"), "api_key=[redacted] ok");
    assert.equal(stripPreviewSecrets("api_key=`a b c"), "api_key=[redacted]");
    // bearer base64 charset: + / and = padding are part of the token
    assert.equal(stripPreviewSecrets("auth Bearer abc+def/ghi== ok"),
      "auth Bearer [redacted] ok");
    assert.equal(stripPreviewSecrets("auth bearer ab+cd/ef== ok"),
      "auth Bearer [redacted] ok");
  });
  it("stripPreviewSecrets extended keywords, separators, escaped JSON", () => {
    assert.equal(stripPreviewSecrets('{"refresh_token": "a b"} ok'),
      '{"refresh_token": [redacted]} ok');
    assert.equal(stripPreviewSecrets("token=abc123 ok"), "token=[redacted] ok");
    assert.equal(stripPreviewSecrets("Authorization: Basic abc123 ok"),
      "Authorization: [redacted] ok");
    assert.equal(stripPreviewSecrets('Authorization: Bearer "a b" ok'),
      "Authorization: [redacted] ok");
    assert.equal(stripPreviewSecrets("passwd=abc123 ok"), "passwd=[redacted] ok");
    assert.equal(stripPreviewSecrets("ACME_API_KEY=abc123 ok"),
      "ACME_API_KEY=[redacted] ok");
    assert.equal(stripPreviewSecrets('api_key => "a b" ok'),
      'api_key => [redacted] ok');
    assert.equal(stripPreviewSecrets("api_key := 'a b' ok"),
      "api_key := [redacted] ok");
    assert.equal(stripPreviewSecrets("{``api_key``: ``a b``} ok"),
      "{``api_key``: [redacted]} ok");
    assert.equal(stripPreviewSecrets('{```api_key```: "a b"} ok'),
      '{```api_key```: [redacted]} ok');
    assert.equal(stripPreviewSecrets(String.raw`{\"api_key\": \"a b c\"} ok`),
      String.raw`{\"api_key\": [redacted]} ok`);
    assert.equal(stripPreviewSecrets(String.raw`{\"api_key\": \"a \\\"b\\\" c\"} ok`),
      String.raw`{\"api_key\": [redacted]} ok`);
    // prose lookalikes stay whole: secretary / tokens / passwords
    assert.equal(
      stripPreviewSecrets("the secretary keeps tokens, tokenize the passwords"),
      "the secretary keeps tokens, tokenize the passwords");
  });
  it("stripPreviewSecrets compound keys, backtick runs, separators, CLI, escaped levels", () => {
    assert.equal(stripPreviewSecrets("AWS_SECRET_ACCESS_KEY=abc123 ok"),
      "AWS_SECRET_ACCESS_KEY=[redacted] ok");
    assert.equal(stripPreviewSecrets("api_key_value=abc123 ok"),
      "api_key_value=[redacted] ok");
    assert.equal(stripPreviewSecrets("API_KEY_2=abc123 ok"),
      "API_KEY_2=[redacted] ok");
    assert.equal(stripPreviewSecrets("dbPassword=abc123 ok"),
      "dbPassword=[redacted] ok");
    assert.equal(stripPreviewSecrets('jwtSecret: "a b" ok'),
      "jwtSecret: [redacted] ok");
    assert.equal(stripPreviewSecrets("myApiKey=abc123 ok"),
      "myApiKey=[redacted] ok");
    assert.equal(stripPreviewSecrets('{"AWS_SECRET_ACCESS_KEY": "a b"} ok'),
      '{"AWS_SECRET_ACCESS_KEY": [redacted]} ok');
    assert.equal(stripPreviewSecrets("access_key=abc123 ok"),
      "access_key=[redacted] ok");
    // secretary / tokens / passwords are not compound keys: no segment
    // or camel boundary inside them, assignment or not
    assert.equal(stripPreviewSecrets("secretary=Jane tokens=5 passwords=weak ok"),
      "secretary=Jane tokens=5 passwords=weak ok");
    assert.equal(stripPreviewSecrets("{````api_key````: ````a b````} ok"),
      "{````api_key````: [redacted]} ok");
    assert.equal(stripPreviewSecrets('{```` api_key ````: "a b"} ok'),
      '{```` api_key ````: [redacted]} ok');
    assert.equal(stripPreviewSecrets("api_key=```` a b ```` ok"),
      "api_key=[redacted] ok");
    assert.equal(stripPreviewSecrets('api_key==="a b" ok'),
      "api_key===[redacted] ok");
    assert.equal(stripPreviewSecrets('api_key::"a b" ok'),
      "api_key::[redacted] ok");
    assert.equal(stripPreviewSecrets('api_key: ="a b" ok'),
      "api_key: =[redacted] ok");
    assert.equal(stripPreviewSecrets('api_key -> "a b" ok'),
      "api_key -> [redacted] ok");
    assert.equal(stripPreviewSecrets("--api-key abc123 ok"),
      "--api-key [redacted] ok");
    assert.equal(stripPreviewSecrets('--api-key "a b" ok'),
      "--api-key [redacted] ok");
    assert.equal(stripPreviewSecrets("--aws-secret-access-key abc123 ok"),
      "--aws-secret-access-key [redacted] ok");
    assert.equal(stripPreviewSecrets("--myApiKey abc123 ok"),
      "--myApiKey [redacted] ok");
    assert.equal(stripPreviewSecrets(String.raw`{\\\"api_key\\\": \\\"a b\\\"} ok`),
      String.raw`{\\\"api_key\\\": [redacted]} ok`);
    assert.equal(stripPreviewSecrets(
      String.raw`{\\\\\\\"api_key\\\\\\\": \\\\\\\"a b\\\\\\\"} ok`),
      String.raw`{\\\\\\\"api_key\\\\\\\": [redacted]} ok`);
    assert.equal(stripPreviewSecrets(String.raw`{\'api_key\': \'a b\'} ok`),
      String.raw`{\'api_key\': [redacted]} ok`);
    assert.equal(stripPreviewSecrets(String.raw`{\\\'api_key\\\': \\\'a b\\\'} ok`),
      String.raw`{\\\'api_key\\\': [redacted]} ok`);
    // escaped backslash before the closing escaped quote still closes:
    // 5 backslashes + quote at level 1, 11 at level 2
    assert.equal(stripPreviewSecrets(String.raw`{\"api_key\": \"a \\\\\"} ok`),
      String.raw`{\"api_key\": [redacted]} ok`);
    assert.equal(stripPreviewSecrets(
      String.raw`{\\\"api_key\\\": \\\"a \\\\\\\\\\\" } ok`),
      String.raw`{\\\"api_key\\\": [redacted] } ok`);
  });
  it("stripPreviewSecrets glued / dotted / padded / escaped-extended", () => {
    // keyword at the end of a fully-glued word
    assert.equal(stripPreviewSecrets("PGPASSWORD=abc123 ok"),
      "PGPASSWORD=[redacted] ok");
    assert.equal(stripPreviewSecrets("DBPASSWORD=abc123 ok"),
      "DBPASSWORD=[redacted] ok");
    assert.equal(stripPreviewSecrets("mypassword=abc123 ok"),
      "mypassword=[redacted] ok");
    assert.equal(stripPreviewSecrets("jwtsecret: abc123 ok"),
      "jwtsecret: [redacted] ok");
    assert.equal(stripPreviewSecrets('{"PGPASSWORD": "a b"} ok'),
      '{"PGPASSWORD": [redacted]} ok');
    // known glued suffix after the keyword, repeated / plural too
    assert.equal(stripPreviewSecrets("passwordhash=abc123 ok"),
      "passwordhash=[redacted] ok");
    assert.equal(stripPreviewSecrets("tokenvalue=abc123 ok"),
      "tokenvalue=[redacted] ok");
    assert.equal(stripPreviewSecrets("passwordhashvalue=abc123 ok"),
      "passwordhashvalue=[redacted] ok");
    assert.equal(stripPreviewSecrets("tokenvalues=abc123 ok"),
      "tokenvalues=[redacted] ok");
    assert.equal(stripPreviewSecrets("mypasswordhash=abc123 ok"),
      "mypasswordhash=[redacted] ok");
    // secretary and friends are neither keyword-at-end nor a known
    // suffix: assignment or not, they stay whole
    assert.equal(stripPreviewSecrets(
      "secretary=Jane secretarial=pool tokens=5 passwords=weak " +
      "tokenize=words passwordless=true passwordhint=pet " +
      "secretname=prod tokenname=ci passwordtype=argon2 ok"),
      "secretary=Jane secretarial=pool tokens=5 passwords=weak " +
      "tokenize=words passwordless=true passwordhint=pet " +
      "secretname=prod tokenname=ci passwordtype=argon2 ok");
    // dotted keys, dotted prefix/suffix segments, dotted CLI flags
    assert.equal(stripPreviewSecrets("api.key=abc123 ok"),
      "api.key=[redacted] ok");
    assert.equal(stripPreviewSecrets("private.key=abc123 ok"),
      "private.key=[redacted] ok");
    assert.equal(stripPreviewSecrets("config.api.key=abc123 ok"),
      "config.api.key=[redacted] ok");
    assert.equal(stripPreviewSecrets('{"api.key": "a b"} ok'),
      '{"api.key": [redacted]} ok');
    assert.equal(stripPreviewSecrets("api_key.value=abc123 ok"),
      "api_key.value=[redacted] ok");
    assert.equal(stripPreviewSecrets("--api.key abc123 ok"),
      "--api.key [redacted] ok");
    assert.equal(stripPreviewSecrets("--db.password abc123 ok"),
      "--db.password [redacted] ok");
    assert.equal(stripPreviewSecrets("--config.api.key abc123 ok"),
      "--config.api.key [redacted] ok");
    assert.equal(stripPreviewSecrets("--passwordhash abc123 ok"),
      "--passwordhash [redacted] ok");
    assert.equal(stripPreviewSecrets("--PGPASSWORD abc123 ok"),
      "--PGPASSWORD [redacted] ok");
    // no keyword in the dotted name / glued word: stays whole
    assert.equal(stripPreviewSecrets(
      "api.version=2 config.file=prod --api.version 2 --secretary Jane ok"),
      "api.version=2 config.file=prod --api.version 2 --secretary Jane ok");
    // backtick padding: multi-space / tab / newline around key + value
    assert.equal(stripPreviewSecrets('{````  api_key  ````: "a b"} ok'),
      '{````  api_key  ````: [redacted]} ok');
    assert.equal(stripPreviewSecrets('{````\t\tapi_key\t\t````: "a b"} ok'),
      '{````\t\tapi_key\t\t````: [redacted]} ok');
    assert.equal(stripPreviewSecrets('{````\n\n api_key \n\n````: "a b"} ok'),
      '{````\n\n api_key \n\n````: [redacted]} ok');
    assert.equal(stripPreviewSecrets("api_key=````\n\n a b \n\n```` ok"),
      "api_key=[redacted] ok");
    assert.equal(stripPreviewSecrets("api_key=````\t\t a b \t\t```` ok"),
      "api_key=[redacted] ok");
    // escaped nesting past 15 backslashes, embedded quote included
    assert.equal(
      stripPreviewSecrets(`{${esc16}api_key${esc16}: ${esc16}a b${esc16}} ok`),
      `{${esc16}api_key${esc16}: [redacted]} ok`);
    assert.equal(
      stripPreviewSecrets(`{${esc31}api_key${esc31}: ${esc31}a b${esc31}} ok`),
      `{${esc31}api_key${esc31}: [redacted]} ok`);
    assert.equal(stripPreviewSecrets(
      `{${esc16}api_key${esc16}: ${esc16}a ${embedded16}b${embedded16} c${esc16}} ok`),
      `{${esc16}api_key${esc16}: [redacted]} ok`);
    // escaped backslash before the close at level 16: a run of
    // (2n+2) + n backslashes before the quote still closes
    const close16 = `${"\\".repeat(50)}"`;
    assert.equal(stripPreviewSecrets(
      `{${esc16}api_key${esc16}: ${esc16}a ${close16}} ok`),
      `{${esc16}api_key${esc16}: [redacted]} ok`);
  });
  it("stripPreviewSecrets mid-quoted keyword, CLI quoted key, flag whitespace", () => {
    // keyword word inside the quoted value: whole span redacts
    assert.equal(stripPreviewSecrets('api_key="alpha password bravo" ok'),
      "api_key=[redacted] ok");
    assert.equal(stripPreviewSecrets('auth Bearer "alpha password bravo" ok'),
      "auth Bearer [redacted] ok");
    assert.equal(stripPreviewSecrets('-- api_key "alpha password bravo" ok'),
      "-- api_key [redacted] ok");
    // CLI space with backtick-run / escaped quoted key, value that
    // itself looks like a key
    assert.equal(stripPreviewSecrets("--``api_key`` passwordhash ok"),
      "--``api_key`` [redacted] ok");
    assert.equal(stripPreviewSecrets(String.raw`--\"api_key\" passwordhash ok`),
      String.raw`--\"api_key\" [redacted] ok`);
    // whitespace flag-key parity, quoted or not
    assert.equal(stripPreviewSecrets("-- api_key abc123 ok"),
      "-- api_key [redacted] ok");
    assert.equal(stripPreviewSecrets("--\tapi-key abc123 ok"),
      "--\tapi-key [redacted] ok");
    assert.equal(stripPreviewSecrets("--\napi_key abc123 ok"),
      "--\napi_key [redacted] ok");
    assert.equal(stripPreviewSecrets("- api_key abc123 ok"),
      "- api_key [redacted] ok");
    assert.equal(stripPreviewSecrets("-- `api_key` abc123 ok"),
      "-- `api_key` [redacted] ok");
    assert.equal(stripPreviewSecrets("-- ``api_key`` passwordhash ok"),
      "-- ``api_key`` [redacted] ok");
    assert.equal(stripPreviewSecrets(String.raw`-- \"api_key\" passwordhash ok`),
      String.raw`-- \"api_key\" [redacted] ok`);
    // no keyword in the flag key / quoted value: stays whole
    assert.equal(stripPreviewSecrets(
      "-- version 2 -- secretary Jane - item one -- `code` sample " +
      'note="alpha password bravo" ok'),
      "-- version 2 -- secretary Jane - item one -- `code` sample " +
      'note="alpha password bravo" ok');
  });
  it("quoted-key value is held until its closing quote arrives", () => {
    const out = [];
    const f = createPreviewFilter((t) => out.push(t));
    f.push('cfg {"api_key": "abc def');
    assert.ok(!out.join("").includes("abc"), out.join(""));
    f.push(' ghi"} rest of answer');
    f.end();
    assert.ok(!out.join("").includes("ghi"), out.join(""));
    assert.ok(out.join("").includes("rest of answer"), out.join(""));
  });
  it("over-cap quoted value swallows through closing quote, not first space", () => {
    const out = [];
    const f = createPreviewFilter((t) => out.push(t));
    f.push(`api_key="${"A".repeat(3000)}`);
    f.push(' still secret tail" visible rest');
    f.end();
    assert.ok(!out.join("").includes("still"), out.join("").slice(0, 200));
    assert.ok(!out.join("").includes("AAAA"), out.join("").slice(0, 200));
    assert.ok(out.join("").includes("visible rest"), out.join(""));
  });
  it("over-cap backtick / quoted-key / fenced values swallow to their terminator", () => {
    for (const [open, close] of [
      ["api_key=`", "` visible rest"],
      ['{"api_key": "', '" visible rest'],
      ["api_key=```", "``` visible rest"],
      ['api_key => "', '" visible rest'],
      ['{``api_key``: "', '" visible rest'],
      ['Authorization: Bearer "', '" visible rest'],
      [String.raw`{\"api_key\": \"`, String.raw`\" visible rest`],
      ["refresh_token=`", "` visible rest"],
      // compound keys, backtick runs 4+ padded, new separators, CLI space
      ['AWS_SECRET_ACCESS_KEY="', '" visible rest'],
      ["dbPassword=`", "` visible rest"],
      ["api_key=```` ", " ```` visible rest"],
      ['{```` api_key ````: "', '" visible rest'],
      ['api_key==="', '" visible rest'],
      ['api_key::"', '" visible rest'],
      ['api_key: ="', '" visible rest'],
      ['api_key -> "', '" visible rest'],
      ['--api-key "', '" visible rest'],
      ["--aws-secret-access-key `", "` visible rest"],
      // escaped JSON deeper levels + escaped single quote
      [String.raw`{\\\"api_key\\\": \\\"`, String.raw`\\\" visible rest`],
      [String.raw`{\'api_key\': \'`, String.raw`\' visible rest`],
      [String.raw`{\\\'api_key\\\': \\\'`, String.raw`\\\' visible rest`],
      // over-cap escaped backslash before the closing escaped quote:
      // the close is still recognised, visible rest survives
      [String.raw`{\"api_key\": \"`, String.raw`\\\\\" visible rest`],
      [String.raw`{\\\"api_key\\\": \\\"`, String.raw`\\\\\\\\\\\" visible rest`],
      // over-cap embedded escaped quote does not end the swallow early
      [String.raw`{\"api_key\": \"`, String.raw`\\\" still secret tail \" visible rest`],
      // glued / dotted keys and CLI flags, padded backticks, and
      // escaped nesting past 15 backslashes (embedded quote too)
      ['PGPASSWORD="', '" visible rest'],
      ["passwordhash=`", "` visible rest"],
      ['api.key="', '" visible rest'],
      ['--api.key "', '" visible rest'],
      ["--passwordhash `", "` visible rest"],
      ['{````\n\n api_key \n\n````: "', '" visible rest'],
      ["api_key=````\n\n", "\n\n```` visible rest"],
      [`{${esc16}api_key${esc16}: ${esc16}`, `${esc16} visible rest`],
      [`{${esc16}api_key${esc16}: ${esc16}`,
        `${embedded16} still secret tail ${esc16} visible rest`],
      // whitespace flag-key, CLI backtick/escaped quoted key, and a
      // keyword word mid quoted value, over cap
      ['-- api_key "', '" visible rest'],
      ['--``api_key`` "', '" visible rest'],
      [String.raw`--\"api_key\" \"`, String.raw`\" visible rest`],
      ["-- ``api_key`` `", "` visible rest"],
      ['api_key="alpha password ', '" visible rest'],
      ['-- api_key "alpha password ', '" visible rest'],
    ]) {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      f.push(`${open}${"A".repeat(3000)}`);
      f.push(` still secret tail${close}`);
      f.end();
      assert.ok(!out.join("").includes("still"), `${open}: ${out.join("").slice(0, 200)}`);
      assert.ok(!out.join("").includes("AAAA"), `${open}: ${out.join("").slice(0, 200)}`);
      assert.ok(out.join("").includes("visible rest"), `${open}: ${out.join("")}`);
    }
  });
  it("over-cap unquoted space-separated values swallow whole token, per form, incremental", () => {
    // The value arrives in chunks, so the hold crosses the cap while
    // the token is still unterminated: the swallow must start at the
    // value, not at the space separating it from the key / scheme —
    // otherwise it ends at that first space and the token previews.
    const forms = [
      // CLI flag + space (glued / whitespace flag, quoted / dotted /
      // glued-suffix key, scheme value)
      "--api-key ", "-- api_key ", "--\tapi-key ", "-api-key ",
      "--``api_key`` ", String.raw`--\"api_key\" `, "--api.key ",
      "--passwordhash ", "--api-key Bearer ", "--api-key=Bearer ",
      // Bearer scheme alone
      "Bearer ", "bearer ", "BEARER ",
      // colon separator (bare / dict / authorization + scheme)
      "password: ", "api_key: ", '{"api_key": ', "Authorization: ",
      "Authorization: Bearer ", "Authorization: Basic ",
      "token: Bearer ", "api_key: Bearer ",
      // other separators with spaces around them
      "api_key = ", "api_key => ", "api_key := ", "api_key -> ",
      // no-space controls
      "api_key=", "password:",
    ];
    for (const open of forms) {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      const text = `pre ${open}${"A".repeat(3000)}SECRET_TAIL visible rest`;
      for (let i = 0; i < text.length; i += 64) f.push(text.slice(i, i + 64));
      f.end();
      const joined = out.join("");
      assert.ok(!joined.includes("AAAA"), `${open}: ${joined.slice(0, 120)}`);
      assert.ok(!joined.includes("SECRET_TAIL"), `${open}: ${joined.slice(0, 120)}`);
      assert.ok(joined.includes("[redacted]"), `${open}: ${joined.slice(0, 120)}`);
      assert.ok(joined.includes("visible rest"), `${open}: ${joined.slice(0, 120)}`);
    }
    // char-by-char for one form of each family: CLI / Bearer / colon
    for (const open of ["--api-key ", "Bearer ", "Authorization: Bearer "]) {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      for (const ch of `pre ${open}${"A".repeat(3000)}SECRET_TAIL visible rest`) {
        f.push(ch);
      }
      f.end();
      const joined = out.join("");
      assert.ok(!joined.includes("AAAA"), `${open} char: ${joined.slice(0, 120)}`);
      assert.ok(!joined.includes("SECRET_TAIL"), `${open} char: ${joined.slice(0, 120)}`);
      assert.ok(joined.includes("visible rest"), `${open} char: ${joined.slice(0, 120)}`);
    }
    // cap crossed by the whitespace run BEFORE the scheme / quote /
    // separator / value arrives: what follows must still resolve as
    // the value, not preview after a swallowed scheme/separator token
    for (const [open, tail] of [
      ["api_key:", "Bearer SECRETVALUE visible rest"],
      ["--api-key", "Bearer SECRETVALUE visible rest"],
      ["password:", "SECRETVALUE visible rest"],
      ["Bearer", "SECRETVALUE visible rest"],
      ["api_key", ": SECRETVALUE visible rest"],
      ["--api-key", '"alpha bravo" visible rest'],
      ["api_key:", '"alpha bravo" visible rest'],
    ]) {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      const text = `pre ${open}${" ".repeat(3000)}${tail}`;
      for (let i = 0; i < text.length; i += 64) f.push(text.slice(i, i + 64));
      f.end();
      const joined = out.join("");
      assert.ok(!joined.includes("SECRETVALUE"), `${open} spaces: ${joined.slice(0, 120)}`);
      assert.ok(!joined.includes("alpha"), `${open} spaces: ${joined.slice(0, 120)}`);
      assert.ok(joined.includes("visible rest"), `${open} spaces: ${joined.slice(0, 120)}`);
    }
    // partial scheme word present when the cap crosses, completed by
    // the next delta
    const out = [];
    const f = createPreviewFilter((t) => out.push(t));
    f.push(`pre api_key:${" ".repeat(3000)}Bea`);
    f.push("rer SECRETVALUE visible rest");
    f.end();
    assert.ok(!out.join("").includes("SECRETVALUE"), out.join("").slice(0, 120));
    assert.ok(out.join("").includes("visible rest"), out.join("").slice(0, 120));
  });
  it("over-cap cap crossed before context completes compacts, never swallow-destroys", () => {
    // The cap can cross while the held tail is still only a PREFIX of
    // a secret context: flag + padding with the key not yet arrived,
    // a partial separator fragment, an escaped-quote backslash run,
    // a backtick run. Swallowing then destroys the context and the
    // real value previews behind it; the tail must compact to a
    // short equivalent prefix instead. Every form below is redacted
    // by stripPreviewSecrets on the whole text.
    const sp = " ".repeat(3000);
    const bs = (n) => "\\".repeat(n);
    const bt = (n) => "`".repeat(n);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      for (let i = 0; i < text.length; i += size) f.push(text.slice(i, i + size));
      f.end();
      return out.join("");
    };
    const forms = [
      // A: whitespace/padding before the CLI key arrives
      `pre --${sp}api-key SECRETVALUE visible rest`,
      `pre -${sp}api-key SECRETVALUE visible rest`,
      `pre --${sp}\`\`api_key\`\` SECRETVALUE visible rest`,
      `pre --${sp}"api_key" SECRETVALUE visible rest`,
      String.raw`pre --${sp}\"api_key\" SECRETVALUE visible rest`,
      `pre --\`\`${sp}api_key\`\` SECRETVALUE visible rest`,
      `pre --"${sp}api_key" SECRETVALUE visible rest`,
      "pre --\\`" + sp + "api_key\\` SECRETVALUE visible rest",
      "pre --\\`api_key" + sp + "\\` SECRETVALUE visible rest",
      `pre --${"\t".repeat(3000)}api-key SECRETVALUE visible rest`,
      `pre --${"\n".repeat(3000)}api-key SECRETVALUE visible rest`,
      `pre --${" \t\n".repeat(1000)}api-key SECRETVALUE visible rest`,
      `pre --${sp}api_ke` + "y SECRETVALUE visible rest",
      `pre --${sp}\`\`api_ke` + "y`` SECRETVALUE visible rest",
      // B: partial spaced separator fragment (-\s*> still arriving)
      `pre api_key${sp}- > SECRETVALUE visible rest`,
      `pre api_key${sp}-\t> SECRETVALUE visible rest`,
      `pre api_key -${sp}> SECRETVALUE visible rest`,
      `pre --api-key${sp}- > SECRETVALUE visible rest`,
      // C: fragment caps — backslash / backtick runs past any bound
      `pre api_key:${sp}${bs(100)}"alpha bravo${bs(100)}" visible rest`,
      `pre api_key:${bs(3000)}"alpha bravo${bs(3000)}" visible rest`,
      `pre --${bs(3000)}"api_key" SECRETVALUE visible rest`,
      `pre --${bt(3000)}api_key${bt(3000)} SECRETVALUE visible rest`,
      `pre --${bt(3000)}${sp}api_key${sp}${bt(3000)} SECRETVALUE visible rest`,
      // padding inside a quoted value before its content arrives
      `pre api_key:"${sp}alpha bravo" visible rest`,
      `pre --api-key "${sp}alpha bravo" visible rest`,
      `pre Bearer "${sp}alpha bravo" visible rest`,
      `pre api_key=\`\`\`${sp}alpha bravo\`\`\` visible rest`,
      // backtick value: inner run shorter than the opening run is
      // content, even when the cap crossed inside the opening run
      `pre api_key=${bt(3000)}alpha ${bt(100)} bravo ${bt(3000)} visible rest`,
    ];
    for (const text of forms) {
      assert.ok(!stripPreviewSecrets(text).includes("SECRETVALUE") &&
        !stripPreviewSecrets(text).includes("bravo"),
        `strip control: ${text.slice(0, 60)}`);
      for (const size of [64, 7]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE"),
          `${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(!joined.includes("bravo"),
          `${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    // char-by-char for one form of each family
    for (const text of [forms[0], forms[12], forms[17], forms[19]]) {
      const joined = run(text, 1);
      assert.ok(!joined.includes("SECRETVALUE") && !joined.includes("bravo"),
        `char: ${text.slice(0, 40)}: ${joined.slice(0, 160)}`);
      assert.ok(joined.includes("visible rest"), `char: ${joined.slice(0, 160)}`);
    }
    // two-delta fragment shapes exactly as audited
    for (const [first, second] of [
      [`pre api_key${sp}- `, "> SECRETVALUE visible rest"],
      [`pre api_key:${sp}${bs(100)}`, `"alpha bravo${bs(100)}" visible rest`],
      [`pre --${sp}`, "api-key SECRETVALUE visible rest"],
    ]) {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      f.push(first); f.push(second); f.end();
      const joined = out.join("");
      assert.ok(!joined.includes("SECRETVALUE") && !joined.includes("bravo"),
        `two-delta ${first.slice(0, 30)}: ${joined.slice(0, 160)}`);
      assert.ok(joined.includes("visible rest"), `two-delta: ${joined.slice(0, 160)}`);
    }
    // prose guards under the same padding: non-secret flag keys and
    // a bare key + space word stay whole (strip-consistent)
    for (const text of [
      `pre --${sp}version SECRETVALUE visible rest`,
      `pre --${sp}secretary SECRETVALUE visible rest`,
      `pre --${sp}help SECRETVALUE visible rest`,
      `pre api_key${sp}SECRETVALUE visible rest`,
    ]) {
      const joined = run(text, 64);
      assert.ok(joined.includes("SECRETVALUE"),
        `prose guard ${text.slice(0, 30)}: ${joined.slice(0, 160)}`);
      assert.ok(joined.includes("visible rest"), `prose guard: ${joined.slice(0, 160)}`);
    }
  });
  it("closing escaped key-quote run and long compound key cross cap, never leak", () => {
    // Two cap-crossing classes stripPreviewSecrets redacts whole:
    // (1) a complete key whose closing escaped-quote backslash run
    // crosses the cap before the quote lands — the held tail is
    // still only a prefix of the secret context, so it must compact
    // (parity), never swallow-destroy the key context; (2) a long
    // compound CLI key (past the old 512 partial-key hold, up to the
    // ~1900-char KEY_CORE maximum) whose flag context must survive
    // until the key completes and the space separator lands.
    const bs = (n) => "\\".repeat(n);
    const bt = (n) => "`".repeat(n);
    const sp = " ".repeat(3000);
    const longKey = `${"a".repeat(64)}_`.repeat(8) + "api_key"; // 527
    const maxKey = `${"a".repeat(64)}_`.repeat(12) + "c".repeat(64) +
      "api_key" + `_${"b".repeat(64)}`.repeat(16); // ~1898, KEY_CORE max
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else for (let i = 0; i < text.length; i += size) f.push(text.slice(i, i + size));
      f.end();
      return out.join("");
    };
    const runRandom = (text, seed) => {
      let s = seed;
      const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      let i = 0;
      while (i < text.length) {
        const n = 1 + Math.floor(rnd() * 700);
        f.push(text.slice(i, i + n));
        i += n;
      }
      f.end();
      return out.join("");
    };
    // [text, secret needle, char-by-char too]
    const forms = [
      // (1) closing escaped key-quote backslash run crosses cap
      [`pre --\\"api_key${bs(3000)}" SECRETVALUE visible rest`, "SECRETVALUE", true],
      [`pre --${bs(3000)}"api_key${bs(3000)}" SECRETVALUE visible rest`, "SECRETVALUE", false],
      [`pre --\\'api_key${bs(3000)}' SECRETVALUE visible rest`, "SECRETVALUE", false],
      ["pre --\\`api_key" + bs(3000) + "` SECRETVALUE visible rest", "SECRETVALUE", false],
      [`pre --api_key${bs(3000)}" SECRETVALUE visible rest`, "SECRETVALUE", true],
      [`pre --api_key${bs(3000)}" "alpha bravo" visible rest`, "bravo", false],
      [`pre \\"api_key${bs(3000)}" : SECRETVALUE visible rest`, "SECRETVALUE", true],
      [`pre {"api_key${bs(3000)}": "alpha bravo"} visible rest`, "bravo", false],
      [`pre \\"api_key${bs(3000)}" = SECRETVALUE visible rest`, "SECRETVALUE", false],
      [`pre --\\"api_key ${bs(3000)}" SECRETVALUE visible rest`, "SECRETVALUE", false],
      [`pre --\\"api_key_value${bs(3000)}" SECRETVALUE visible rest`, "SECRETVALUE", false],
      [`pre --passwordhash${bs(3000)}" SECRETVALUE visible rest`, "SECRETVALUE", false],
      [`pre --\\"${longKey}${bs(3000)}" SECRETVALUE visible rest`, "SECRETVALUE", false],
      // sibling: closing backtick run crosses cap (key quote any run)
      [`pre --\`api_key${bt(3000)} SECRETVALUE visible rest`, "SECRETVALUE", false],
      [`pre \`${longKey}${bt(3000)}: SECRETVALUE visible rest`, "SECRETVALUE", false],
      [`pre \`api_key${bt(3000)}: SECRETVALUE visible rest`, "SECRETVALUE", false],
      [`pre -- \`\`api_key${bt(3000)} SECRETVALUE visible rest`, "SECRETVALUE", false],
      // backtick value opening run: a shorter inner run is content
      [`pre --api_key ${bt(3000)}alpha ${bt(100)} bravo ${bt(3000)} visible rest`,
        "bravo", false],
      [`pre Bearer ${bt(3000)}alpha ${bt(100)} bravo ${bt(3000)} visible rest`,
        "bravo", false],
      // (2) long compound key past the old 512 partial-key hold
      [`pre --${longKey} SECRETVALUE visible rest`, "SECRETVALUE", true],
      [`pre --${sp}${longKey} SECRETVALUE visible rest`, "SECRETVALUE", true],
      [`pre --"${longKey}" SECRETVALUE visible rest`, "SECRETVALUE", true],
      ["pre --``" + longKey + "`` SECRETVALUE visible rest", "SECRETVALUE", false],
      [`pre --\\"${longKey}\\" SECRETVALUE visible rest`, "SECRETVALUE", false],
      [`pre --${`${"a".repeat(64)}.`.repeat(8)}api.key SECRETVALUE visible rest`,
        "SECRETVALUE", false],
      [`pre --${`${"a".repeat(63)}B`.repeat(8)}ApiKey SECRETVALUE visible rest`,
        "SECRETVALUE", false],
      [`pre ${longKey}: SECRETVALUE visible rest`, "SECRETVALUE", false],
      [`pre {"${longKey}": "alpha bravo"} visible rest`, "bravo", false],
      [`pre --${maxKey} SECRETVALUE visible rest`, "SECRETVALUE", false],
      [`pre ${maxKey}: SECRETVALUE visible rest`, "SECRETVALUE", false],
      // value that itself looks like a long key, mid quoted value
      [`pre api_key="alpha ${longKey} bravo" visible rest`, "bravo", false],
      [`pre Bearer ${longKey} visible rest`, "a".repeat(64), false],
    ];
    for (const [text, needle, charToo] of forms) {
      assert.ok(!stripPreviewSecrets(text).includes(needle),
        `strip control: ${text.slice(0, 50)}`);
      const sizes = charToo ? [1, 7, 64, 512, 0] : [7, 64, 512, 0];
      for (const size of sizes) {
        const joined = run(text, size);
        assert.ok(!joined.includes(needle),
          `${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    // random splits on the two audited shapes
    for (const text of [forms[0][0], forms[15][0], forms[16][0]]) {
      for (const seed of [1, 42, 999]) {
        const joined = runRandom(text, seed);
        assert.ok(!joined.includes("SECRETVALUE"),
          `random${seed} ${text.slice(0, 30)}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"), `random${seed}: ${joined.slice(0, 160)}`);
      }
    }
    // prose guards at the same lengths: non-secret long flag keys, a
    // bare long key + space word, and a lookalike + backslash run
    // all stay whole (strip-consistent)
    for (const text of [
      `pre --${`${"a".repeat(64)}_`.repeat(8)}version SECRETVALUE visible rest`,
      `pre --${`${"a".repeat(64)}_`.repeat(8)}secretary SECRETVALUE visible rest`,
      `pre ${longKey} SECRETVALUE visible rest`,
      `pre --secretary${bs(3000)}" SECRETVALUE visible rest`,
      `pre --\\"version${bs(3000)}" SECRETVALUE visible rest`,
      `pre --${"a".repeat(3000)} SECRETVALUE visible rest`,
      // camel suffix past the suffix bound is prose to strip, and
      // must resolve promptly, not backtrack over word partitions
      `pre --apiKey${"B".repeat(600)} SECRETVALUE visible rest`,
      `pre --apiKey${"Value".repeat(120)} SECRETVALUE visible rest`,
      // a backslash run the quote does not land adjacent to is
      // token content: compaction must not remove an even run and
      // create a space/quote adjacency strip never saw
      `pre --api_key${bs(3000)} " SECRETVALUE visible rest`,
      `pre --api_key${bs(3000)} SECRETVALUE visible rest`,
      `pre api_key=${bs(3000)} "SECRETVALUE bravo" visible rest`,
    ]) {
      assert.ok(stripPreviewSecrets(text).includes("SECRETVALUE"),
        `strip prose control: ${text.slice(0, 50)}`);
      for (const size of [64, 7]) {
        const joined = run(text, size);
        assert.ok(joined.includes("SECRETVALUE"),
          `prose guard ${text.slice(0, 30)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `prose guard ${text.slice(0, 30)}: ${joined.slice(0, 160)}`);
      }
    }
  });
  it("opening-quote-only key + quoted value span and digit-segment keys", () => {
    // An opening key quote with no closing quote before the value:
    // the whitespace-separated (or adjacent) quote token that follows
    // is ambiguous — closing key quote + plain value, or opening
    // quote of a quoted value span. A closed span proves the value
    // reading (its inner shorter backtick run is content, however
    // long the opening run ran); without one, the closing reading
    // keeps the visible rest. Compaction must never collapse the
    // ambiguous run and destroy its length. Digit-segment compound
    // keys are valid KEY_CORE suffixes and must resolve promptly in
    // strip and stream alike, in every position.
    const bt = (n) => "`".repeat(n);
    const sp = " ".repeat(3000);
    const A = "A".repeat(3000);
    const d = (n) => "9".repeat(n);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else for (let i = 0; i < text.length; i += size) f.push(text.slice(i, i + size));
      f.end();
      return out.join("");
    };
    const span = `${bt(3000)} alpha ${bt(1000)} SECRETVALUE ${bt(3000)} visible rest`;
    const forms = [
      // audited shape, every opening-quote type
      `pre --"api_key ${span}`,
      `pre --'api_key ${span}`,
      String.raw`pre --\"api_key ` + span,
      String.raw`pre --\'api_key ` + span,
      `pre --${bt(1)}api_key ${span}`,
      `pre --${bt(2)}api_key ${span}`,
      `pre --${bt(4)}api_key ${span}`,
      "pre --\\`api_key " + span,
      `pre --"api_key\t${span}`,
      `pre --"api_key\n${span}`,
      `pre -"api_key ${span}`,
      `pre --"aws_secret_access_key_value ${span}`,
      `pre --"api_key ${bt(3000)} alpha ${bt(100)} SECRETVALUE ${bt(3000)} visible rest`,
      // small closed span: strip itself must prefer the span reading
      `pre --"api_key ${bt(4)} alpha ${bt(2)} SECRETVALUE ${bt(4)} visible rest`,
      `pre --${bt(2)}api_key ${bt(2)} alpha SECRETVALUE ${bt(2)} visible rest`,
      // other value quote types, space after the opening quote
      `pre --"api_key " alpha ${A} SECRETVALUE bravo" visible rest`,
      `pre --'api_key ' alpha ${A} SECRETVALUE bravo' visible rest`,
      String.raw`pre --\"api_key \" alpha ` + `${A} SECRETVALUE bravo` +
        String.raw`\" visible rest`,
      `pre --${bt(2)}api_key " alpha ${A} SECRETVALUE bravo" visible rest`,
      `pre --"api_key ' alpha ${A} SECRETVALUE bravo' visible rest`,
      // adjacent small spans, plain and escaped token (the trailing
      // backslash of the closing token must not release the hold)
      `pre --"api_key" alpha SECRETVALUE bravo" visible rest`,
      String.raw`pre --"api_key\" alpha SECRETVALUE bravo\" visible rest`,
      // equal / padded / adjacent runs, scheme inside the span
      `pre --${bt(3000)}api_key ${span}`,
      `pre --${bt(2)} api_key ${bt(4)} alpha ${bt(2)} SECRETVALUE ${bt(4)} visible rest`,
      `pre --${bt(3000)} api_key ${span}`,
      `pre --"api_key${bt(3000)} alpha ${bt(1000)} SECRETVALUE ${bt(3000)} visible rest`,
      `pre --${bt(2)}api_key${bt(3000)} alpha ${bt(1000)} SECRETVALUE ${bt(3000)} visible rest`,
      `pre --${bt(2)}api_key ${bt(4)} Bearer alpha SECRETVALUE ${bt(4)} visible rest`,
      // dict / separator forms: separator proves the value reading
      `pre {${bt(2)}api_key: ${span}`,
      `pre ${bt(2)}api_key: ${span}`,
      `pre --${bt(2)}api_key: ${span}`,
      // controls: bare / closed quoted key + backtick value
      `pre --api_key ${span}`,
      `pre --"api_key" ${span}`,
      `pre --${bt(2)}api_key${bt(2)} ${span}`,
    ];
    for (const text of forms) {
      const stripped = stripPreviewSecrets(text);
      assert.ok(!stripped.includes("SECRETVALUE"),
        `strip control: ${text.slice(0, 50)}: ${stripped.slice(0, 160)}`);
      assert.ok(stripped.includes("visible rest"),
        `strip visible: ${text.slice(0, 50)}`);
      for (const size of [7, 64, 512, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE"),
          `${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    for (const text of [forms[0], forms[6], forms[14], forms[20], forms[21], forms[27]]) {
      const joined = run(text, 1);
      assert.ok(!joined.includes("SECRETVALUE"),
        `char: ${text.slice(0, 40)}: ${joined.slice(0, 160)}`);
      assert.ok(joined.includes("visible rest"), `char: ${joined.slice(0, 160)}`);
    }
    // closing-quote reading preserved: no closed span, plain value
    // redacts and the visible rest survives, long runs included
    for (const text of [
      `pre --${bt(3000)}${sp}api_key${sp}${bt(3000)} SECRETVALUE visible rest`,
      `pre --${bt(2)}api_key ${bt(3000)} SECRETVALUE visible rest`,
      `pre --${bt(2)}api_key ${bt(2)} SECRETVALUE visible rest`,
      `pre --"api_key " SECRETVALUE visible rest`,
      `pre --${bt(2)}api_key${bt(3000)} SECRETVALUE visible rest`,
      `pre --${bt(2)}api_key ${bt(3000)} Bearer "alpha ${A} SECRETVALUE bravo" visible rest`,
    ]) {
      assert.ok(!stripPreviewSecrets(text).includes("SECRETVALUE"),
        `strip closing control: ${text.slice(0, 50)}`);
      for (const size of [7, 64, 512, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE"),
          `closing ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `closing ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    // digit-segment / mixed compound keys: valid suffixes, prompt
    // strip + stream, every position and chunking
    const keyForms = [
      `pre --api_key_${d(64)}_${d(64)} SECRETVALUE visible rest`,
      `pre --api_key_${d(64)}_${d(64)}_${d(64)} SECRETVALUE visible rest`,
      `pre --api_key${`_${d(16)}`.repeat(4)} SECRETVALUE visible rest`,
      `pre --api_key${`_${d(8)}`.repeat(8)} SECRETVALUE visible rest`,
      `pre --api_key${`_${d(4)}`.repeat(16)} SECRETVALUE visible rest`,
      `pre api_key_${d(64)}_${d(64)}=SECRETVALUE visible rest`,
      `pre {"api_key_${d(64)}_${d(64)}": "alpha SECRETVALUE"} visible rest`,
      `pre --${d(64)}_${d(64)}_api_key SECRETVALUE visible rest`,
      `pre --${d(64)}password SECRETVALUE visible rest`,
      `pre --apiKey${d(64)}${d(64)} SECRETVALUE visible rest`,
      `pre --api_key${"_abc123def456".repeat(8)} SECRETVALUE visible rest`,
      `pre --api_key${"_123abc456def".repeat(8)} SECRETVALUE visible rest`,
      `pre --api_key${`_${d(8)}value`.repeat(8)} SECRETVALUE visible rest`,
      `pre --api_key${"_value".repeat(16)} SECRETVALUE visible rest`,
      `pre --apiKey${"Value".repeat(16)} SECRETVALUE visible rest`,
      `pre --apiKey${"Hash".repeat(16)} SECRETVALUE visible rest`,
      `pre --apiKey${"VALUE".repeat(16)} SECRETVALUE visible rest`,
      `pre --password${"hashvalue".repeat(8)} SECRETVALUE visible rest`,
      `pre --password${"plaintext".repeat(16)} SECRETVALUE visible rest`,
      `pre --${"Value".repeat(12)}_api_key SECRETVALUE visible rest`,
      `pre --dbPassword_secretary SECRETVALUE visible rest`,
      `pre --passwordvaluesvalue SECRETVALUE visible rest`,
      `pre --passwordhashesvalue SECRETVALUE visible rest`,
    ];
    const t0 = Date.now();
    for (const text of keyForms) {
      assert.ok(!stripPreviewSecrets(text).includes("SECRETVALUE"),
        `strip key control: ${text.slice(0, 60)}`);
      for (const size of [64, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE"),
          `key ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `key ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    assert.ok(Date.now() - t0 < 10000, `digit-segment matrix ${Date.now() - t0}ms`);
    // prose at the same shapes stays whole: bare key + space word,
    // suffix past the repetition bound, lookalikes
    for (const text of [
      `pre api_key_${d(64)}_${d(64)} SECRETVALUE visible rest`,
      `pre --apiKey${"Value".repeat(20)} SECRETVALUE visible rest`,
      `pre --apiKey${"VALUE".repeat(20)} SECRETVALUE visible rest`,
      `pre --password${"hashvalue".repeat(10)} SECRETVALUE visible rest`,
      `pre --secretary_${d(64)}_${d(64)} SECRETVALUE visible rest`,
    ]) {
      assert.ok(stripPreviewSecrets(text).includes("SECRETVALUE"),
        `strip prose key control: ${text.slice(0, 60)}`);
      const joined = run(text, 64);
      assert.ok(joined.includes("SECRETVALUE"),
        `prose key ${text.slice(0, 40)}: ${joined.slice(0, 160)}`);
      assert.ok(joined.includes("visible rest"),
        `prose key ${text.slice(0, 40)}: ${joined.slice(0, 160)}`);
    }
  });
  it("ambiguous span token: adjacency, diff-char, guard and pair forms", () => {
    // The quote token after an opening-quote-only (or bare adjacent)
    // CLI key must read consistently in strip and stream for every
    // opening/token char combination, adjacency, run length and
    // content start. A different-char token definitely opens the
    // value: unclosed it redacts to end-of-text, whatever the
    // content starts with. A closed span wins over the closing-key
    // reading even when its content starts with a quote/backslash
    // or a scheme + quoted pair, because the closing token after
    // the secret distinguishes it from the scheme-protect form
    // (no closing token: closing reading, visible rest survives).
    const bt = (n) => "`".repeat(n);
    const A = "A".repeat(3000);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else for (let i = 0; i < text.length; i += size) f.push(text.slice(i, i + size));
      f.end();
      return out.join("");
    };
    const closed = [
      // adjacent backtick span, every opening incl. bare, run
      // lengths, inner shorter run and no inner run
      `pre --"api_key${bt(2)} alpha ${bt(1)} SECRETVALUE ${bt(2)} visible rest`,
      `pre --"api_key${bt(2)} alpha SECRETVALUE ${bt(2)} visible rest`,
      `pre --api_key${bt(4)} alpha ${bt(2)} SECRETVALUE ${bt(4)} visible rest`,
      `pre --api_key${bt(1)}alpha SECRETVALUE ${bt(1)} visible rest`,
      `pre --"api_key${bt(1)}alpha SECRETVALUE ${bt(1)} visible rest`,
      `pre --${bt(2)}api_key${bt(4)}alpha SECRETVALUE ${bt(4)} visible rest`,
      `pre --'api_key${bt(100)} alpha ${bt(50)} SECRETVALUE ${bt(100)} visible rest`,
      `pre --"api_key"alpha SECRETVALUE bravo" visible rest`,
      `pre --'api_key'alpha SECRETVALUE bravo' visible rest`,
      String.raw`pre --"api_key\"alpha SECRETVALUE bravo\" visible rest`,
      String.raw`pre --"api_key\`alpha SECRETVALUE \` visible rest`,
      // closed span content starting quote/backslash or scheme +
      // quoted pair, every scheme, opening and token variant
      `pre --"api_key ${bt(4)} Bearer "x" SECRETVALUE ${bt(4)} visible rest`,
      `pre --"api_key ${bt(4)} Basic 'x' SECRETVALUE ${bt(4)} visible rest`,
      `pre --'api_key ${bt(4)} Digest "x" SECRETVALUE ${bt(4)} visible rest`,
      String.raw`pre --\"api_key ` + `${bt(4)} token \\"x\\" SECRETVALUE ${bt(4)} visible rest`,
      `pre --"api_key ${bt(4)} "x" SECRETVALUE ${bt(4)} visible rest`,
      `pre --"api_key ${bt(4)} alpha Bearer "x" SECRETVALUE ${bt(4)} visible rest`,
      `pre --"api_key ${bt(4)} \\x SECRETVALUE ${bt(4)} visible rest`,
      `pre --api_key${bt(4)} Bearer "x" SECRETVALUE ${bt(4)} visible rest`,
      `pre --${bt(2)}api_key ${bt(4)} Bearer "x" SECRETVALUE ${bt(4)} visible rest`,
      `pre --"api_key ${bt(1)} Bearer "x" SECRETVALUE ${bt(1)} visible rest`,
      String.raw`pre --"api_key \` Bearer "x" SECRETVALUE \` visible rest`,
      String.raw`pre --"api_key \` Bearer \`x\` SECRETVALUE \` visible rest`,
      String.raw`pre --"api_key \` Bearer ` + bt(1) + "x" + bt(1) +
        String.raw` SECRETVALUE \` visible rest`,
      // same-char inner pair (content-start / scheme) with a
      // closing token after the secret: plain, escaped, backtick
      `pre --"api_key " Bearer "x" SECRETVALUE " visible rest`,
      `pre --"api_key " "x" SECRETVALUE " visible rest`,
      `pre --'api_key " Bearer "x" SECRETVALUE " visible rest`,
      `pre --${bt(2)}api_key " "x" SECRETVALUE " visible rest`,
      `pre --api_key"Bearer "x" SECRETVALUE " visible rest`,
      String.raw`pre --\"api_key \" Bearer \"x\" SECRETVALUE \" visible rest`,
      String.raw`pre --'api_key \" Bearer "x" SECRETVALUE \" visible rest`,
      `pre --"api_key ${bt(4)} ${bt(4)}x${bt(4)} SECRETVALUE ${bt(4)} visible rest`,
      `pre --"api_key ${bt(4)} Bearer ${bt(4)}x${bt(4)} SECRETVALUE ${bt(4)} visible rest`,
      `pre --"api_key ${bt(4)} ${bt(2)}x${bt(2)} SECRETVALUE ${bt(4)} visible rest`,
      // long content / long run through the cap, same forms
      `pre --"api_key${bt(4)}alpha ${A} SECRETVALUE ${bt(4)} visible rest`,
      `pre --"api_key ${bt(4)} Bearer "x" ${A} SECRETVALUE ${bt(4)} visible rest`,
      `pre --"api_key ${bt(4)} "x" ${A} SECRETVALUE ${bt(4)} visible rest`,
      `pre --"api_key " Bearer "x" ${A} SECRETVALUE " visible rest`,
      `pre --"api_key " "x" ${A} SECRETVALUE " visible rest`,
      String.raw`pre --\"api_key \" Bearer \"x\" ` + `${A} SECRETVALUE \\" visible rest`,
      `pre --"api_key ${bt(3000)} Bearer "x" SECRETVALUE ${bt(3000)} visible rest`,
      // single-backtick token, inner backtick pair
      `pre --"api_key ${bt(1)} ${bt(2)}x${bt(2)} SECRETVALUE ${bt(1)} visible rest`,
      `pre --"api_key ${bt(1)} Bearer ${bt(2)}x${bt(2)} SECRETVALUE ${bt(1)} visible rest`,
    ];
    for (const text of closed) {
      const stripped = stripPreviewSecrets(text);
      assert.ok(!stripped.includes("SECRETVALUE"),
        `strip closed: ${text.slice(0, 50)}: ${stripped.slice(0, 160)}`);
      assert.ok(stripped.includes("visible rest"),
        `strip closed visible: ${text.slice(0, 50)}: ${stripped.slice(0, 160)}`);
      for (const size of [1, 7, 64, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE"),
          `closed ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `closed visible ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    const unclosedDiff = [
      // different-char long backtick token, every opening,
      // space and adjacent, content-start quote / scheme quote
      `pre --"api_key ${bt(3000)} alpha SECRETVALUE bravo visible rest`,
      `pre --'api_key ${bt(3000)} alpha SECRETVALUE bravo visible rest`,
      String.raw`pre --\"api_key ` + `${bt(3000)} alpha SECRETVALUE bravo visible rest`,
      String.raw`pre --\'api_key ` + `${bt(3000)} alpha SECRETVALUE bravo visible rest`,
      `pre --"api_key${bt(3000)} alpha SECRETVALUE bravo visible rest`,
      `pre --"api_key ${bt(3000)} "x" SECRETVALUE bravo visible rest`,
      `pre --"api_key ${bt(3000)} Bearer "x" SECRETVALUE bravo visible rest`,
      // escaped-backtick token and content-start guard holes
      String.raw`pre --"api_key \` alpha SECRETVALUE bravo visible rest`,
      String.raw`pre --"api_key\`alpha SECRETVALUE bravo visible rest`,
      `pre --"api_key ${bt(4)} "x" SECRETVALUE bravo visible rest`,
      `pre --${bt(2)}api_key " "x" SECRETVALUE bravo visible rest`,
      `pre --"api_key ' 'x' SECRETVALUE bravo visible rest`,
      `pre --"api_key ${bt(4)} \\x SECRETVALUE bravo visible rest`,
      `pre --"api_key ' Bearer 'x' SECRETVALUE bravo visible rest`,
      String.raw`pre --"api_key \` alpha ${A} SECRETVALUE bravo visible rest`,
      `pre --"api_key ${bt(4)} "x" ${A} SECRETVALUE bravo visible rest`,
      `pre --"api_key ${bt(1)} Bearer ${bt(2)}x${bt(2)} SECRETVALUE bravo visible rest`,
    ];
    for (const text of unclosedDiff) {
      assert.ok(!stripPreviewSecrets(text).includes("SECRETVALUE"),
        `strip unclosed diff: ${text.slice(0, 50)}`);
      for (const size of [1, 7, 64, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE"),
          `unclosed diff ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    // controls: no closing token after the pair — the closing-key
    // reading governs and the visible rest survives
    for (const text of [
      `pre --${bt(2)}api_key ${bt(4)} Bearer "alpha SECRETVALUE bravo" visible rest`,
      `pre --"api_key " Bearer "alpha SECRETVALUE bravo" visible rest`,
      `pre --"api_key " "alpha SECRETVALUE bravo" visible rest`,
      `pre --"api_key" SECRETVALUE visible rest`,
    ]) {
      const stripped = stripPreviewSecrets(text);
      assert.ok(!stripped.includes("SECRETVALUE"),
        `strip control: ${text.slice(0, 50)}: ${stripped.slice(0, 160)}`);
      assert.ok(stripped.includes("visible rest"),
        `strip control visible: ${text.slice(0, 50)}`);
      for (const size of [7, 64, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE"),
          `control ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `control visible ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
  });
  it("Bearer spaced quote over cap and escaped token + plain pair agree strip/stream", () => {
    // Defect 1: standalone Bearer + quoted value whose content is
    // whitespace-separated from the opening token, over the hold
    // cap. The generic space-prefix parse consumed the value quote
    // as a closing key quote, so the over-cap swallow ran unquoted
    // and emitted the secret after the first content word. Every
    // token, spaced or adjacent content, must hide the secret and
    // keep the visible rest, at every chunking.
    // Defect 2: an escaped-quote value containing a plain
    // same-char pair. Strip read the escaped token as a bare
    // unquoted token and showed pair + secret; the stream swallow
    // hid everything. Chosen semantics (leak-safe, both sides):
    // the escaped delimiter opens the value span and plain /
    // shorter-run / embedded quote runs inside are content; only
    // a closing-class run ends it. Visible rest survives exactly
    // when a closing delimiter follows the secret.
    const bt = (n) => "`".repeat(n);
    const bs = (n) => "\\".repeat(n);
    const A = "A".repeat(3000);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else for (let i = 0; i < text.length; i += size) f.push(text.slice(i, i + size));
      f.end();
      return out.join("");
    };
    const tokens = ['"', "'", bt(1), bt(4), bt(100),
      '\\"', "\\'", "\\`", '\\\\"', "\\\\'", "\\\\`"];
    for (const tok of tokens) {
      for (const sp of [" ", ""]) {
        const text = `pre Bearer ${tok}${sp}alpha ${A} SECRETVALUE ${tok} visible rest`;
        assert.ok(!stripPreviewSecrets(text).includes("SECRETVALUE"),
          `strip bearer ${JSON.stringify(tok)} sp=${sp.length}`);
        for (const size of [1, 7, 64, 0]) {
          const joined = run(text, size);
          assert.ok(!joined.includes("SECRETVALUE"),
            `bearer ${JSON.stringify(tok)} sp=${sp.length} chunk${size}: ${joined.slice(0, 160)}`);
          assert.ok(joined.includes("visible rest"),
            `bearer visible ${JSON.stringify(tok)} chunk${size}: ${joined.slice(0, 160)}`);
        }
      }
    }
    // Bearer variants and content starts, spaced content, over cap
    for (const text of [
      `pre bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre BEARER " alpha ${A} SECRETVALUE " visible rest`,
      `pre BeArEr\t" alpha ${A} SECRETVALUE " visible rest`,
      `pre Bearer\n\n" alpha ${A} SECRETVALUE " visible rest`,
      `pre Bearer    " alpha ${A} SECRETVALUE " visible rest`,
      `pre Bearer " x ${A} SECRETVALUE " visible rest`,
      `pre Bearer " 9 ${A} SECRETVALUE " visible rest`,
      String.raw`pre Bearer " \x ${A} SECRETVALUE " visible rest`,
      `pre my_bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre "bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre "my_bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre Authorization Bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre --api_key Bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre api_key Bearer " alpha ${A} SECRETVALUE " visible rest`,
    ]) {
      assert.ok(!stripPreviewSecrets(text).includes("SECRETVALUE"),
        `strip bearer variant: ${text.slice(0, 50)}`);
      for (const size of [1, 7, 64, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE"),
          `bearer variant ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `bearer variant visible chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    // keyword + space forms strip reads as prose stay prose over
    // the cap too (no partial head redaction, no swallowed quote):
    // only a bearer-form key or a Bearer scheme makes the space
    // form a secret; Basic/Digest/Token standalone, a non-Bearer
    // scheme after a key, a quoted bearer key and double Bearer
    // are prose to strip, so the stream must show them whole.
    for (const text of [
      `pre api_key " alpha ${A} SECRETVALUE " visible rest`,
      `pre password " alpha ${A} SECRETVALUE " visible rest`,
      `pre Token " alpha ${A} SECRETVALUE " visible rest`,
      `pre Basic " alpha ${A} SECRETVALUE " visible rest`,
      `pre Digest " alpha ${A} SECRETVALUE " visible rest`,
      `pre api_key Basic " alpha ${A} SECRETVALUE " visible rest`,
      `pre api_key Digest " alpha ${A} SECRETVALUE " visible rest`,
      `pre api_key Token " alpha ${A} SECRETVALUE " visible rest`,
      `pre Authorization Basic " alpha ${A} SECRETVALUE " visible rest`,
      `pre "bearer" " alpha ${A} SECRETVALUE " visible rest`,
      `pre Bearer Basic " alpha ${A} SECRETVALUE " visible rest`,
      `pre Bearer Bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre myBearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre bearer_token " alpha ${A} SECRETVALUE " visible rest`,
      `pre api_key ${A} SECRETVALUE visible rest`,
      `pre password ${A} SECRETVALUE visible rest`,
    ]) {
      const stripped = stripPreviewSecrets(text);
      assert.ok(stripped.includes("SECRETVALUE"),
        `strip prose space: ${text.slice(0, 50)}`);
      for (const size of [7, 64, 0]) {
        const joined = run(text, size);
        assert.ok(joined.includes("SECRETVALUE"),
          `prose space ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `prose space visible chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes(A),
          `prose space whole chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    // keyword-space prose containing a definite secret context:
    // releasing the prose must not split that context from its
    // value at the release boundary
    for (const text of [
      `pre password " alpha --token ${A} SECRETVALUE " visible rest`,
      `pre api_key " alpha password="bravo ${A} SECRETVALUE" visible rest`,
      `pre api_key " alpha Bearer "bravo ${A} SECRETVALUE" visible rest`,
      `pre api_key Basic " alpha password=${A} SECRETVALUE " visible rest`,
    ]) {
      const stripped = stripPreviewSecrets(text);
      for (const size of [7, 64, 0]) {
        const joined = run(text, size);
        for (const needle of ["SECRETVALUE", A, "visible rest"]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `prose inner context ${needle.slice(0, 10)} chunk${size}: ` +
            `strip=${stripped.slice(0, 120)} stream=${joined.slice(0, 120)}`);
        }
      }
    }
    // escaped token + plain pair, every definite context, closed
    // and unclosed, over cap: pair and secret hide in both strip
    // and stream; visible rest survives only when closed.
    const pairForms = [
      ['\\"', '"'], ["\\'", "'"], ["\\`", bt(1)], ["\\`", bt(4)],
      ['\\\\"', '"'], ['\\\\"', '\\"'],
    ];
    // A same-level escaped pair is not content: its opening token
    // is the closing delimiter, in strip and stream alike; the
    // span contexts below pin that visibility agreement.
    const spanPairForms = [...pairForms, ['\\"', '\\"']];
    const definite = [
      (o, p, c) => `pre --api_key ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre api_key=${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre Bearer ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre --api_key Bearer ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre Authorization: Bearer ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
    ];
    for (const make of definite) {
      for (const [open, pair] of pairForms) {
        for (const closing of [`${open} `, ""]) {
          const text = make(open, pair, closing);
          const stripped = stripPreviewSecrets(text);
          assert.ok(!stripped.includes("SECRETVALUE") && !stripped.includes(A),
            `strip esc+pair ${JSON.stringify(open)}/${JSON.stringify(pair)} ` +
            `closed=${!!closing}: ${stripped.slice(0, 160)}`);
          assert.equal(stripped.includes("visible rest"), !!closing,
            `strip esc+pair visible closed=${!!closing}: ${stripped.slice(0, 160)}`);
          for (const size of [1, 7, 64, 0]) {
            const joined = run(text, size);
            assert.ok(!joined.includes("SECRETVALUE") && !joined.includes(A),
              `esc+pair ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
            assert.equal(joined.includes("visible rest"), !!closing,
              `esc+pair visible chunk${size} closed=${!!closing}: ${joined.slice(0, 160)}`);
          }
        }
      }
    }
    // ambiguous / diff / bare-adjacent counterparts: stream
    // visibility of secret, pair and visible rest matches strip
    // exactly, closed and unclosed.
    const spanContexts = [
      (o, p, c) => `pre --"api_key" ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre --"api_key ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre --'api_key ${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
      (o, p, c) => `pre --api_key${o} ${p}${A}${p} SECRETVALUE bravo ${c}visible rest`,
    ];
    for (const make of spanContexts) {
      for (const [open, pair] of spanPairForms) {
        for (const closing of [`${open} `, ""]) {
          const text = make(open, pair, closing);
          const stripped = stripPreviewSecrets(text);
          for (const size of [7, 64, 0]) {
            const joined = run(text, size);
            for (const needle of ["SECRETVALUE", A, "visible rest"]) {
              assert.equal(joined.includes(needle), stripped.includes(needle),
                `span esc+pair ${needle} ${text.slice(0, 40)} chunk${size}: ` +
                `strip=${stripped.slice(0, 120)} stream=${joined.slice(0, 120)}`);
            }
          }
        }
      }
    }
    // plain token + escaped pair: definite single-backtick value
    // treats \` as embedded content like the plain quote forms;
    // ambiguous/diff span forms match strip visibility.
    for (const text of [
      `pre --api_key ${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
      `pre api_key=${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
      `pre Bearer ${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
      `pre --api_key " alpha \\"${A}\\" SECRETVALUE bravo " visible rest`,
      `pre Bearer " alpha \\"${A}\\" SECRETVALUE bravo " visible rest`,
    ]) {
      assert.ok(!stripPreviewSecrets(text).includes("SECRETVALUE"),
        `strip plain+esc: ${text.slice(0, 50)}`);
      for (const size of [1, 7, 64, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE") && !joined.includes(A),
          `plain+esc ${text.slice(0, 40)} chunk${size}: ${joined.slice(0, 160)}`);
        assert.ok(joined.includes("visible rest"),
          `plain+esc visible chunk${size}: ${joined.slice(0, 160)}`);
      }
    }
    // Ambiguous/diff single-backtick span with an inner escaped
    // pair away from content start / scheme: secret, pair and
    // visible visibility agree (strip hides the pair through
    // sequential pattern reparse; the stream post-token swallow
    // emulates it — see the fix14 pin below).
    for (const text of [
      `pre --api_key${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
      `pre --${bt(1)}api_key ${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
      `pre --"api_key ${bt(1)} alpha \\${bt(1)}${A}\\${bt(1)} SECRETVALUE bravo ${bt(1)} visible rest`,
    ]) {
      const stripped = stripPreviewSecrets(text);
      for (const size of [7, 64, 0]) {
        const joined = run(text, size);
        for (const needle of ["SECRETVALUE", "visible rest"]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `span plain+esc ${needle} chunk${size}: ` +
            `strip=${stripped.slice(0, 120)} stream=${joined.slice(0, 120)}`);
        }
      }
    }
    // short forms: the chosen escaped-span semantics in strip
    // exacts, and stream agreement at every split chunking
    assert.equal(
      stripPreviewSecrets('pre --api_key \\" "alpha" SECRETVALUE bravo visible rest'),
      "pre --api_key [redacted]");
    assert.equal(
      stripPreviewSecrets('pre --api_key \\" "alpha" SECRETVALUE \\" visible rest'),
      "pre --api_key [redacted] visible rest");
    assert.equal(
      stripPreviewSecrets('pre api_key=\\" alpha "bravo" charlie \\" visible rest'),
      "pre api_key=[redacted] visible rest");
    assert.equal(
      stripPreviewSecrets(`pre api_key=${bs(2)}" ${bs(1)}"alpha${bs(1)}" SECRETVALUE ${bs(2)}" visible rest`),
      "pre api_key=[redacted] visible rest");
    for (const text of [
      'pre --api_key \\" "alpha" SECRETVALUE bravo visible rest',
      'pre api_key=\\" "alpha" SECRETVALUE \\" visible rest',
      'pre Bearer \\" "alpha" SECRETVALUE bravo visible rest',
      'pre Bearer " alpha bravo " visible rest',
    ]) {
      for (const size of [1, 7, 0]) {
        const joined = run(text, size);
        assert.ok(!joined.includes("SECRETVALUE") && !joined.includes("alpha"),
          `short esc/bearer chunk${size}: ${joined}`);
      }
    }
  });
  it("preview separator reparse, prose inner guard, long segment, pair content agree", () => {
    // Fix14 auditor send-back. (1) Spaced-quote content starting
    // with a separator: strip's sequential patterns reparse the
    // quote as the value opening and hide the quoted span; the
    // stream separator parse swallowed only the first token.
    // (2) Prose-release inner guard: a head context merely
    // ending the head was read as consuming the inner context,
    // but strip sequential consumption pairs double Bearer
    // (first consumes second, inner fresh). (3) Long compound
    // segment keyword split at the 1024 word-start bound.
    // (4) Pair content in ambiguous/diff spans: strip's CLI
    // reparse hides the glued pair token. (5) my-bearer Bearer
    // and myBearer splits are prose to strip and must show.
    const A = "A".repeat(3000);
    const B = "Bearer";
    const PC = "PAIRSECRETVALUE".repeat(300);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else for (let i = 0; i < text.length; i += size) f.push(text.slice(i, i + size));
      f.end();
      return out.join("");
    };
    const agree = (text, sizes, needles = ["SECRETVALUE", A, "visible"]) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of needles) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle.slice(0, 12)} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // (1) separator-prefix content, every context/token/separator
    for (const ctx of [B, "my_bearer", "my-bearer", '"bearer ',
        "--api_key", '--"api_key', "api_key Bearer",
        "Authorization: Bearer", "--api_key Bearer"]) {
      for (const tok of ['"', "'", "`", "```", '\\"', "\\'", "\\`"]) {
        agree(`pre ${ctx} ${tok} =x ${A} SECRETVALUE ${tok} visible rest`,
          [64]);
      }
    }
    for (const sep of [":x", "=>x", "->x", "= x", "==x", ": x"]) {
      agree(`pre ${B} " ${sep} ${A} SECRETVALUE " visible rest`, [7, 64]);
      agree(`pre --api_key \` ${sep} ${A} SECRETVALUE \` visible rest`,
        [64]);
    }
    agree(`pre ${B} " =x ${A} SECRETVALUE " visible rest`, [1, 7, 64, 0]);
    // prose / definite-separator controls stay exact
    for (const text of [
      `pre api_key " =x ${A} SECRETVALUE " visible rest`,
      `pre myBearer " =x ${A} SECRETVALUE " visible rest`,
      `pre "bearer" " =x ${A} SECRETVALUE " visible rest`,
      `pre ${B} = "alpha ${A} SECRETVALUE" visible rest`,
      `pre --"api_key" = "alpha ${A} SECRETVALUE" visible rest`,
      `pre ${B} " = "alpha ${A} SECRETVALUE" visible rest`,
    ]) agree(text, [7, 64, 0]);
    // (2) double/triple Bearer outer + inner contexts
    for (const text of [
      `pre ${B} ${B} " alpha password="bravo ${A} SECRETVALUE" visible`,
      `pre api_key " alpha ${B} ${B} ${B} "bravo ${A} SECRETVALUE" visible`,
      `pre ${B} ${B} ${B} " alpha ${A} SECRETVALUE " visible`,
      `pre ${B} ${B} " alpha --token ${A} SECRETVALUE " visible`,
      `pre ${B} ${B} ${B} " alpha --token ${A} SECRETVALUE " visible`,
      `pre ${B} ${B} ${B} " alpha password="bravo ${A} SECRETVALUE" visible`,
      `pre ${B} ${B} " alpha --"api_key " alpha ${A} SECRETVALUE " visible`,
      `pre ${B} ${B} ${B} " alpha --"api_key " alpha ${A} SECRETVALUE " visible`,
      `pre ${B} ${B} " alpha ${A} SECRETVALUE " visible`,
    ]) agree(text, [1, 7, 64, 0]);
    // (3) long compound segment keyword, chunk7 alignment
    for (const n of [1019, 1020, 1021, 2000]) {
      const p = "a".repeat(n);
      agree(`pre ${p}_bearer " alpha ${A} SECRETVALUE " visible`, [1, 7, 64]);
      agree(`pre ${p}_api_key=${A} SECRETVALUE visible`, [1, 7, 64]);
      agree(`pre ${p}_mypassword=${A} SECRETVALUE visible`, [7, 64]);
    }
    // (4) pair content: diff/ambiguous hide the pair token,
    // bare-adjacent shows it; escaped-bt pair in single-bt spans
    // at content start / scheme / after alpha; same-level
    // escaped pair unclosed.
    const pairNeedles = ["PAIRSECRETVALUE", "SECRETVALUE", "visible"];
    for (const text of [
      `pre --"api_key \` alpha \`${PC}\` SECRETVALUE bravo \` visible`,
      `pre --"api_key " alpha "${PC}" SECRETVALUE bravo " visible`,
      `pre --api_key\` alpha \`${PC}\` SECRETVALUE bravo \` visible`,
      `pre --"api_key \` \\\`${PC}\\\` SECRETVALUE bravo \` visible`,
      `pre --"api_key \` Bearer \\\`${PC}\\\` SECRETVALUE bravo \` visible`,
      `pre --"api_key \` alpha \\\`${PC}\\\` SECRETVALUE bravo \` visible`,
      `pre --"api_key \\" alpha \\"${PC}\\" SECRETVALUE bravo visible`,
      `pre --"api_key \\" \\"${PC}\\" SECRETVALUE bravo visible`,
    ]) agree(text, [7, 64, 0], pairNeedles);
    // inner definite pair inside a quoted span: assignment/CLI
    // patterns redact it first, so the outer span closes after
    // it; a separator outer (same assignment pattern, leftmost)
    // and an inner Bearer pair show the secret instead.
    for (const text of [
      `pre ${B} " password="bravo ${A} SECRETVALUE" " visible rest`,
      `pre --api_key " password="bravo ${A} SECRETVALUE" " visible rest`,
      `pre --"api_key" " password="bravo ${A} SECRETVALUE" visible rest`,
      `pre Authorization: ${B} " password="bravo ${A} SECRETVALUE" " visible rest`,
      `pre ${B} " ${B} "bravo ${A} SECRETVALUE" " visible rest`,
    ]) agree(text, [7, 64]);
    // (5) safe inconsistency: prose to strip shows whole
    agree(`pre my-bearer ${B} " alpha ${A} SECRETVALUE " visible`, [1, 7, 64, 0]);
    agree(`pre myBearer " alpha ${A} SECRETVALUE " visible`, [1, 7, 64, 0]);
    // repeated Bearer parity over a long run
    agree(`pre ${`${B} `.repeat(4000)}" alpha ${A} SECRETVALUE " visible`,
      [64]);
    agree(`pre ${`${B} `.repeat(3999)}" alpha ${A} SECRETVALUE " visible`,
      [64]);
  });
  it("preview pair content parity at every escaped-quote level", () => {
    // Fix15 auditor send-back: a designated inner pair (content
    // start or after a Bearer scheme) inside an ambiguous /
    // bare-adjacent span with NO outer closing token leaked its
    // content at even escaped-quote levels (2, 4, 6) while strip
    // hid it under the closing-key reading. The ambiguous-suffix
    // reconstruction replaced the outer token with a plain quote,
    // flipping the pair token's parity so strip reparsed it as a
    // plain span terminator. Reconstruction must preserve the
    // outer token (level, char, spacing) at every level/head/
    // start/closing combination. Also: my-bearer spaced-quote
    // over cap lost its preserved prefix vs strip.
    const PC = "PAIRSECRETVALUE".repeat(300);
    const A = "A".repeat(3000);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else if (size < 0) {
        const sizes = [1, 13, 64, 3, 128, 7, 31, 2, 97];
        let i = 0;
        let k = 0;
        while (i < text.length) {
          const n = sizes[k++ % sizes.length];
          f.push(text.slice(i, i + n));
          i += n;
        }
      } else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of ["PAIRSECRETVALUE", "SECRETVALUE", "visible"]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // canonical even-level form, every chunking incl. random
    const tok2 = `${"\\".repeat(2)}"`;
    agree(`pre --"api_key ${tok2} ${tok2}${PC}${tok2} SECRETVALUE visible rest`,
      [1, 3, 7, 64, 0, -1]);
    agree(`pre --api_key${tok2} Bearer ${tok2}${PC}${tok2} SECRETVALUE visible rest`,
      [1, 3, 7, 64, 0, -1]);
    // levels 0-8 x heads x starts x outer closing, chunk64
    for (let level = 0; level <= 8; level++) {
      const tok = `${"\\".repeat(level)}"`;
      for (const head of [
        `pre --"api_key ${tok}`,
        `pre --"api_key${tok}`,
        `pre --api_key${tok}`,
      ]) {
        for (const start of [" ", "", " Bearer ", " alpha "]) {
          for (const closing of [` ${tok}`, ""]) {
            agree(`${head}${start}${tok}${PC}${tok} SECRETVALUE${closing} visible rest`,
              [64]);
          }
        }
      }
    }
    // other quote chars at even levels, content-start and scheme
    for (const q of ["'", "`"]) {
      for (const level of [2, 4, 6]) {
        const tok = `${"\\".repeat(level)}${q}`;
        agree(`pre --${q}api_key ${tok} ${tok}${PC}${tok} SECRETVALUE visible rest`,
          [7, 64]);
        agree(`pre --api_key${tok} Bearer ${tok}${PC}${tok} SECRETVALUE visible rest`,
          [7, 64]);
      }
    }
    // my-bearer prefix exactness over cap (secret/visible agreed,
    // the preserved compound prefix was lost)
    for (const text of [
      `pre my-bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre my_bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre config.bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre "my_bearer " alpha ${A} SECRETVALUE " visible rest`,
      `pre my-bearer " =x ${A} SECRETVALUE " visible rest`,
    ]) {
      for (const size of [7, 64]) {
        assert.equal(run(text, size), stripPreviewSecrets(text),
          `my-bearer exact chunk${size}: ${text.slice(0, 40)}`);
      }
    }
  });
  it("preview different-level pair and inner assignment agree strip", () => {
    // Fix16 auditor send-back: a designated pair at a LOWER
    // escaped-quote level than the outer span token
    // (--"api_key\\"\"PAIR…\" SECRET \\" visible, 1<=Lp<Lo<=8,
    // outer token glued to the key, glued/alpha content start,
    // outer closing present) leaked pair + secret at every
    // chunking over and under the cap while strip hid both:
    // the ambiguous hold / pair-span content units could not
    // consume a shorter-run token, so the tail released as
    // prose before the outer closing landed. A shorter-run
    // token is embedded span content, as strip's ordinary span
    // already classified it. Also: an inner assignment quoted
    // value inside an unquoted CLI / Bearer token
    // (--api_key password='alpha …') leaked past the first
    // space inside the inner quote, including when the cap
    // crossed in the outer token before the inner context
    // arrived; strip's assignment pattern runs first, so the
    // swallow switches to the inner terminator. Needles are
    // non-overlapping.
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else if (size < 0) {
        const sizes = [1, 13, 64, 3, 128, 7, 31, 2, 97];
        let i = 0;
        let k = 0;
        while (i < text.length) {
          const n = sizes[k++ % sizes.length];
          f.push(text.slice(i, i + n));
          i += n;
        }
      } else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of [PAIR, SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    const tok = (n, q) => `${"\\".repeat(n)}${q}`;
    // canonical over-cap and under-cap, every chunking
    agree(`pre --"api_key${tok(2, '"')}${tok(1, '"')}${PAIR.repeat(300)}` +
      `${tok(1, '"')} ${SEC} ${tok(2, '"')} ${VIS} rest`,
      [1, 3, 7, 64, 0, -1]);
    agree(`pre --"api_key${tok(2, '"')}${tok(1, '"')}${PAIR}` +
      `${tok(1, '"')} ${SEC} ${tok(2, '"')} ${VIS} rest`,
      [1, 3, 7, 64, 0, -1]);
    // Lp<Lo matrix: all quote chars, glued heads, all starts,
    // outer closing present, under and over cap, chunk64
    for (const q of ['"', "'", "`"]) {
      for (let lo = 1; lo <= 8; lo++) {
        for (let lp = 1; lp < lo; lp++) {
          for (const head of [`--${q}api_key${tok(lo, q)}`,
              `--api_key${tok(lo, q)}`]) {
            for (const start of ["", " ", " Bearer ", "alpha "]) {
              for (const pairBody of [PAIR, PAIR.repeat(200)]) {
                agree(`pre ${head}${start}${tok(lp, q)}${pairBody}` +
                  `${tok(lp, q)} ${SEC} ${tok(lo, q)} ${VIS} rest`, [64]);
              }
            }
          }
        }
      }
    }
    // outer closing absent: closing-key reading governs
    for (const q of ['"', "'", "`"]) {
      for (const [lo, lp] of [[2, 1], [3, 1], [3, 2], [8, 7]]) {
        for (const head of [`--${q}api_key${tok(lo, q)}`,
            `--api_key${tok(lo, q)}`]) {
          for (const start of ["", " ", " Bearer ", "alpha "]) {
            for (const pairBody of [PAIR, PAIR.repeat(200)]) {
              agree(`pre ${head}${start}${tok(lp, q)}${pairBody}` +
                `${tok(lp, q)} ${SEC} ${VIS} rest`, [64]);
            }
          }
        }
      }
    }
    // controls: Lp>=Lo, plain outer/pair, spaced head, cross-char
    for (const [lo, lp] of [[0, 0], [0, 1], [1, 0], [2, 2], [1, 2], [3, 5]]) {
      for (const head of [`--"api_key${tok(lo, '"')}`,
          `--api_key${tok(lo, '"')}`, `--"api_key ${tok(lo, '"')}`]) {
        for (const start of ["", " ", " Bearer ", "alpha "]) {
          for (const closing of [` ${tok(lo, '"')}`, ""]) {
            agree(`pre ${head}${start}${tok(lp, '"')}${PAIR.repeat(200)}` +
              `${tok(lp, '"')} ${SEC}${closing} ${VIS} rest`, [64]);
          }
        }
      }
    }
    for (const [q1, q2] of [['"', "'"], ["'", '"'], ['"', "`"], ["`", '"']]) {
      for (const [lo, lp] of [[2, 1], [1, 2], [0, 1], [1, 0]]) {
        agree(`pre --${q1}api_key${tok(lo, q1)}${tok(lp, q2)}` +
          `${PAIR.repeat(200)}${tok(lp, q2)} ${SEC} ${tok(lo, q1)} ${VIS} rest`,
          [7, 64]);
      }
    }
    // inner assignment quoted value in an unquoted outer token
    const H = PAIR.repeat(300);
    agree(`pre --api_key password=\\\\'--token ${H} \\\\\\\\' ${VIS} rest`,
      [1, 7, 64, 0, -1]);
    for (const text of [
      `pre --api_key password='alpha ${H} ' ${VIS} rest`,
      `pre Bearer password='alpha ${H} ' ${VIS} rest`,
      `pre --api_key "password"='alpha ${H} ' ${VIS} rest`,
      `pre --api_key password = 'alpha ${H} ' ${VIS} rest`,
      `pre --api_key password=Bearer 'alpha ${H} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} 'SECRETGLUED ${VIS} rest`,
      `pre --api_key password='alpha ${H} ${VIS} rest`,
      `pre --api_key password='x' ${H} ${VIS} rest`,
      `pre --api_key alpha='beta ${H} ' ${VIS} rest`,
      `pre api_key=password='alpha ${H} ' ${VIS} rest`,
      `pre --api_key ${"a".repeat(2101)},password='alpha ${H} ' ${VIS} rest`,
      `pre --api_key ${"a".repeat(2101)},"password"='alpha ${H} ' ${VIS} rest`,
    ]) agree(text, [7, 64]);
  });
  it("preview glued second and third inner assignments agree strip", () => {
    // Fix17 auditor send-back (fix16 regression): a second inner
    // assignment glued to the first inner value's closing quote
    // (--api_key password='alpha <cap> ',token='beta SECRET ')
    // leaked the second value at every chunking while strip hid
    // both and the parent did not leak. The glued remainder
    // swallowed as an unquoted token with no inner watch re-armed,
    // so it ended at the first space inside the second quoted
    // value. The post-inner glued token must re-arm the inner
    // watch recursively: a further inner quoted value switches
    // the swallow to its terminator, whose glued remainder
    // re-arms again (third, fourth, …). Needles non-overlapping;
    // agree() also pins the controls strip shows whole.
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const THIRD = "THIRDSECRETVALUE";
    const FOURTH = "FOURTHSECRETVALUE";
    const VIS = "VISIBLETAIL";
    const H = PAIR.repeat(300);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else if (size < 0) {
        const sizes = [1, 13, 64, 3, 128, 7, 31, 2, 97];
        let i = 0;
        let k = 0;
        while (i < text.length) {
          const n = sizes[k++ % sizes.length];
          f.push(text.slice(i, i + n));
          i += n;
        }
      } else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of [PAIR, SEC, THIRD, FOURTH, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // canonical, every chunking; second value also over the cap
    agree(`pre --api_key password='alpha ${H} ',token='beta ${SEC} ' ` +
      `${VIS} rest`, [1, 3, 7, 64, 0, -1]);
    agree(`pre --api_key password='alpha ${H} ',token='beta ${H} ${SEC} ' ` +
      `${VIS} rest`, [7, 64]);
    // outers: Bearer, cap crossed in filler before the first
    // inner, filler between the inners, quoted outer, ambiguous
    // span post-token
    for (const text of [
      `pre Bearer password='alpha ${H} ',token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key ${"a".repeat(2101)},password='alpha ${H} ',` +
        `token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',${"a".repeat(2101)},` +
        `token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key "password='alpha ${H} ',token='beta ${SEC} '" ` +
        `${VIS} rest`,
      `pre --"api_key "alpha ${H} ",token='beta ${SEC} ' ${VIS} rest`,
    ]) agree(text, [7, 64]);
    // glue / separator shapes between and inside the inners
    for (const text of [
      `pre --api_key password='alpha ${H} ';token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} 'token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token = 'beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',"token"='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token:'beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token=>'beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token=Bearer 'beta ${SEC} ' ` +
        `${VIS} rest`,
      `pre --api_key password='alpha ${H} ',alpha=beta,token='beta ${SEC} ' ` +
        `${VIS} rest`,
    ]) agree(text, [7, 64]);
    // quote chars: second inner double / backtick / backtick-run /
    // escaped, first inner backtick / backtick-run / escaped
    for (const text of [
      `pre --api_key password='alpha ${H} ',token="beta ${SEC} " ${VIS} rest`,
      "pre --api_key password='alpha " + H + " ',token=`beta " + SEC +
        " ` " + VIS + " rest",
      "pre --api_key password='alpha " + H + " ',token=``beta " + SEC +
        " `` " + VIS + " rest",
      `pre --api_key password='alpha ${H} ',token=\\'beta ${SEC} \\' ` +
        `${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token=\\"beta ${SEC} \\" ` +
        `${VIS} rest`,
      "pre --api_key password=`alpha " + H + " `,token='beta " + SEC +
        " ' " + VIS + " rest",
      "pre --api_key password=``alpha " + H + " ``,token='beta " + SEC +
        " ' " + VIS + " rest",
      `pre --api_key password=\\'alpha ${H} \\',token='beta ${SEC} ' ` +
        `${VIS} rest`,
    ]) agree(text, [7, 64]);
    // junk segment glue before the second key: the candidate
    // segment walk absorbs dots/underscores into the key start,
    // so the inner watch must also try the segment start strip
    // matches at (…token=, …dbPassword=, …-token=), including a
    // first inner behind cap-crossing filler
    for (const text of [
      `pre --api_key password='alpha ${H} '...token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} '._token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} '...dbPassword='beta ${SEC} ' ` +
        `${VIS} rest`,
      `pre --api_key password='alpha ${H} '...-token='beta ${SEC} ' ` +
        `${VIS} rest`,
      `pre --api_key ${"a".repeat(2101)}...password='alpha ${H} ${SEC} ' ` +
        `${VIS} rest`,
      `pre --api_key password='alpha ${H} '...tokenValue='beta ${SEC} ' ` +
        `${VIS} rest`,
      `pre --api_key password='alpha ${H} '${"x".repeat(70)}.token=` +
        `'beta ${SEC} ' ${VIS} rest`,
      // control: a glued run past the prefix bound is not a key
      // and strip shows the tail; the watch must not invent one
      `pre --api_key password='alpha ${H} '${"x".repeat(70)}password=` +
        `'beta ${SEC} ' ${VIS} rest`,
      `pre --api_key ${"a".repeat(2101)},${"x".repeat(70)}password=` +
        `'beta ${SEC} ' ${VIS} rest`,
    ]) agree(text, [7, 64]);
    // third and fourth glued inners recurse the same way
    agree(`pre --api_key password='alpha ${H} ',token='beta ${SEC} ',` +
      `secret='gamma ${THIRD} ' ${VIS} rest`, [1, 7, 64, 0, -1]);
    agree(`pre --api_key password='alpha ${H} ',token="beta ${SEC} ";` +
      "secret=`gamma " + THIRD + " `,password='delta " + FOURTH +
      ` ' ${VIS} rest`, [7, 64]);
    // second inner unclosed: hides to end, as strip reads it
    agree(`pre --api_key password='alpha ${H} ',token='beta ${SEC} ` +
      `${VIS} rest`, [7, 64]);
    // controls strip shows: spaced second is a fresh assignment
    // (hidden), plain glued / unquoted second / non-secret second
    // / earlier unquoted secret assignment show the tail whole
    for (const text of [
      `pre --api_key password='alpha ${H} ' token='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} 'SECRETGLUED ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',token=beta${SEC} ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',alpha='beta ${SEC} ' ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',alpha='beta gamma',` +
        `token='beta ${SEC} ' ${VIS} rest`,
    ]) agree(text, [7, 64]);
    // earliest unquoted assignment governs the glued token at
    // every chunking, even when it is chunked away before the
    // later candidate arrives
    agree(`pre --api_key password='alpha ${H} ',password=beta,` +
      `token='beta ${SEC} ' ${VIS} rest`, [1, 7, 64]);
  });
  it("preview quoted-outer inner assignment and glued partial keys agree strip", () => {
    // Fix18 auditor send-back: (1) a quoted Bearer / CLI outer
    // containing an inner assignment plus an over-cap quoted
    // assignment (Bearer ',token='beta SEC 'password="alpha H ")
    // leaked SEC + H at every chunking while strip hid both:
    // strip's assignment pattern runs first and redacts the inner
    // values, leaving the outer quote unclosed, but the stream
    // closed the outer span at the inner value's opening quote
    // (glued after junk, so no inner-starter boundary matched)
    // and released the glued remainder. The span scan must
    // resolve the inner context sequentially: an active inner
    // assignment / CLI quoted value nests, a candidate inside an
    // earlier assignment's unquoted or different-quote value is
    // consumed without nesting. (2) A glued second key that is
    // only a partial/plural suffix (tokens=, tokenh=, …) overhid
    // the tail strip shows: the separator had landed, so the
    // closed-key grammar governs, not the open fragment grammar.
    // (3) A hyphen long-run glued second (x65-password=) overhid
    // at small chunkings: the fragment fast path retained only
    // the segment after the hyphen, discarding the run that
    // makes strip's lookbehind reject that segment start.
    // Needles are non-overlapping (SEC also pins the prose-release
    // sentinel, which must not collide with OUTERSECRETVALUE).
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
    const H = PAIR.repeat(300);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else if (size < 0) {
        const sizes = [1, 13, 64, 3, 128, 7, 31, 2, 97];
        let i = 0;
        let k = 0;
        while (i < text.length) {
          const n = sizes[k++ % sizes.length];
          f.push(text.slice(i, i + n));
          i += n;
        }
      } else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of [PAIR, SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // canonical quoted-outer inner + over-cap second, every chunking
    agree(`Bearer ',token='beta ${SEC} 'password="alpha ${H} "`,
      [1, 3, 7, 64, 0, -1]);
    // outer quote chars, CLI outer, non-secret second, space
    // before the second, junk glue before the inner key, and the
    // fuzz family shape (assignment junk before _password=)
    for (const text of [
      `Bearer ",token="beta ${SEC} "password='alpha ${H} '`,
      "Bearer `,token=`beta " + SEC + " `password=\"alpha " + H + " \"",
      `pre --api_key ',token='beta ${SEC} 'password="alpha ${H} " ${VIS} rest`,
      `Bearer ',token='beta ${SEC} 'x="alpha ${H} "`,
      `Bearer ',token='beta ${SEC} ' password="alpha ${H} "`,
      `Bearer ';token='beta ${SEC} ';password="alpha ${H} "`,
      `Bearer "alpha=beta._password="alpha ${H} " ${VIS} rest`,
      // assignment wholly inside the quoted outer, at content
      // start: outer quote stays open after it, VIS hides; a
      // closed-quoted key crossing the outer quote shows VIS
      `Bearer "password = "beta ${SEC} "password="alpha ${H} " ${VIS} rest`,
      `Bearer "password="alpha ${H} " ${VIS} rest`,
      `pre --api_key "password='alpha ${H} ' ${VIS} rest`,
      `Bearer "password"='alpha ${H} ' ${VIS} rest`,
      `Bearer ',tokenvalue='beta ${SEC} 'password="alpha ${H} "`,
      // controls strip shows SEC: partial/plural inner key and a
      // hyphen long-run inner key are not assignments, so the
      // outer span closes at their quote; the over-cap second
      // assignment still hides H
      `Bearer ',tokens='beta ${SEC} 'password="alpha ${H} " ${VIS} rest`,
      `Bearer ',${"x".repeat(65)}-password='beta ${SEC} '` +
        `password="alpha ${H} " ${VIS} rest`,
      // earliest assignment governs: candidate inside an unquoted
      // value (token=password="…) is consumed without nesting, so
      // the outer closes at the value's closing quote and VIS
      // shows; candidate inside a different-quote value likewise
      `Bearer "token=password="alpha ${H} " ${VIS} rest`,
      `Bearer ' token="alpha ${H} ' ${SEC} " ' ${VIS} rest`,
      // prose-release remainder: SEC shows, over-cap password
      // value hides (sentinel must not collide with SEC)
      `beta ${SEC} 'password="alpha ${H} " ${VIS} rest`,
    ]) agree(text, [1, 7, 64, 0]);
    // glued second partial/plural keys strip shows whole
    for (const key of ["tokens", "passwords", "secrets", "tokenh",
        "tokenva", "passwordh", "tokenbase6"]) {
      agree(`pre --api_key password='alpha ${H} ',${key}='beta ${SEC} ' ` +
        `${VIS} rest`, [1, 7, 64, 0]);
    }
    // glued second known-suffix keys strip hides
    for (const key of ["tokenvalue", "passwordhash", "tokenvalues"]) {
      agree(`pre --api_key password='alpha ${H} ',${key}='beta ${SEC} ' ` +
        `${VIS} rest`, [7, 64]);
    }
    // hyphen long-run glued second strip shows at every chunking;
    // short hyphen run and underscore/dot long runs are real keys
    for (const glue of [`${"x".repeat(65)}-`, `${"x".repeat(100)}-`]) {
      agree(`pre --api_key password='alpha ${H} ',${glue}password=` +
        `'beta ${SEC} ' ${VIS} rest`, [1, 3, 7, 64, 0]);
    }
    for (const glue of [`${"x".repeat(64)}-`, `${"x".repeat(65)}_`,
        `${"x".repeat(65)}.`]) {
      agree(`pre --api_key password='alpha ${H} ',${glue}password=` +
        `'beta ${SEC} ' ${VIS} rest`, [1, 7, 64]);
    }
  });
  it("preview glued CLI/Bearer sequential contexts agree strip", () => {
    // Fix19 auditor send-back: (1) a glued CLI / Bearer quoted
    // value after non-key quoted junk (x='beta SEC '--token
    // "alpha H ") leaked H at every chunking: the held tail
    // started at the junk keyword word, prose release read it
    // as a space-form key, and its inner-context search only
    // tried the maximal quote walk-back start, not the flag /
    // Bearer word start. Authorization / api_key=Bearer forms
    // reach the same prose release after their outer span
    // closes at the inner assignment quote. (2) A same-quote
    // inner CLI inside a quoted Bearer outer after an inner
    // assignment pair (Bearer ",token="beta SEC "--token
    // "alpha H ") released VIS strip hides: the hold split at
    // --token, losing the outer quote strip's sequential
    // redactions leave unclosed. Closed-quoted / unquoted
    // governing values and a strip-oracle governing-context
    // check now extend the hold. (3) Soup shapes of the same
    // sequential class: separator-start quoted content whose
    // assignment value token crosses the closing quote
    // (--api_key `:{`H …), and a keyword candidate inside a
    // governing unquoted token (authorization: ]SEC--api_key
    // …). Glued-second / inner-watch contexts extend to CLI /
    // Bearer quoted values by strip pattern rank: assignment
    // inside a CLI token, assignment / CLI / Bearer inside a
    // Bearer token, same-rank inner contexts consumed not
    // nested.
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
    const H = PAIR.repeat(300);
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of [PAIR, SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // canonical glued CLI after junk, every chunking
    agree(`pre x='beta ${SEC} '--token "alpha ${H} " ${VIS} rest`,
      [1, 7, 64, 0]);
    for (const text of [
      `pre x='beta ${SEC} 'Bearer "alpha ${H} " ${VIS} rest`,
      `pre x="beta ${SEC} "--token 'alpha ${H} ' ${VIS} rest`,
      "pre x='beta " + SEC + " '--token `alpha " + H + " ` " + VIS + " rest",
      `pre x='beta ${SEC} '--"token" "alpha ${H} " ${VIS} rest`,
      `Authorization: Bearer ',token='beta ${SEC} '--token "alpha ${H} " ${VIS} rest`,
      `api_key=Bearer ',token='beta ${SEC} 'Bearer "alpha ${H} " ${VIS} rest`,
      // controls: spaced / comma / semicolon glue, secret first
      // assignment, glued assignment second
      `pre x='beta ${SEC} ' --token "alpha ${H} " ${VIS} rest`,
      `pre x='beta ${SEC} ',--token "alpha ${H} " ${VIS} rest`,
      `pre x='beta ${SEC} ';--token "alpha ${H} " ${VIS} rest`,
      `pre password='beta ${SEC} '--token "alpha ${H} " ${VIS} rest`,
      `pre x='beta ${SEC} 'password="alpha ${H} " ${VIS} rest`,
    ]) agree(text, [7, 64, 0]);
    // canonical same-quote inner CLI in quoted Bearer outer
    agree(`Bearer ",token="beta ${SEC} "--token "alpha ${H} " ${VIS} rest`,
      [1, 7, 64, 0]);
    for (const text of [
      `Bearer ",token="beta ${SEC} " --token "alpha ${H} " ${VIS} rest`,
      `Bearer ',token='beta ${SEC} '--token "alpha ${H} " ${VIS} rest`,
      `Bearer ",token="beta ${SEC} "password="alpha ${H} " ${VIS} rest`,
      `Bearer ",token="beta ${SEC} "Bearer "alpha ${H} " ${VIS} rest`,
      // short forms resolve whole, not only over the cap
      `Bearer ",token="beta ${SEC} "--token "alpha beta " ${VIS} rest`,
      `--api_key \`:{` + `abc ${SEC} ${VIS} rest`,
    ]) agree(text, [1, 7, 64, 0]);
    // glued-second / inner CLI and Bearer by outer rank: Bearer
    // outer hides, CLI outer token absorbs the flag / Bearer
    // word and the quoted value shows
    for (const text of [
      `pre Bearer password='alpha ${H} ',--token "beta ${SEC} " ${VIS} rest`,
      `pre Bearer password='alpha ${H} ',Bearer "beta ${SEC} " ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',--token "beta ${SEC} " ${VIS} rest`,
      `pre --api_key password='alpha ${H} ',Bearer "beta ${SEC} " ${VIS} rest`,
      `pre Bearer x,--token "alpha ${H} " ${VIS} rest`,
      `pre Bearer x,Bearer "alpha ${H} " ${VIS} rest`,
      `pre --api_key x,--token "alpha ${H} " ${VIS} rest`,
      `pre --api_key x,Bearer "alpha ${H} " ${VIS} rest`,
      // same-rank inner contexts are consumed, not nested
      `x,--token "Bearer "alpha ${H} " ${SEC} " ${VIS} rest`,
      `x,password="token="alpha ${H} " ${SEC} " ${VIS} rest`,
      `x,Bearer "--token "alpha ${H} " ${VIS} rest`,
      `x,--token "password="alpha ${H} " ${VIS} rest`,
    ]) agree(text, [7, 64, 0]);
    // soup minimized shapes, every chunking
    agree("--api_key `:{`" + H, [1, 7, 64, 0]);
    agree(`authorization: ]${SEC}--api_key ";`, [1, 7, 64, 0]);
    agree(`--password [${SEC} Bearer "`, [1, 7, 64, 0]);
    for (const text of [
      "--api_key `:{`abc " + SEC + " " + VIS + " rest",
      "--api_key `:{ " + H + " ` " + VIS + " rest",
      `Bearer ":{abc"def ${SEC} ${VIS} rest`,
      `Bearer ":{ abc" ${SEC} ${VIS} rest`,
      `authorization: ]${SEC} rest`,
      `--password [${SEC} rest`,
    ]) agree(text, [7, 64, 0]);
  });
  it("preview fix20: CLI quoted-span reparse, separator-glue head, perf", () => {
    // (1) Separator-start ambiguous span content: strip's
    // assignment pattern consumes the inner value first, then
    // the span token reparses unclosed over NEEDLEONE. Small
    // chunks used to emit the assignment reading and preview
    // NEEDLEONE whole. Exact strip equality at every split.
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of ["NEEDLEONE", PAIR, SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    for (const text of [
      `-apikey":"": NEEDLEONE" ${VIS} rest`,
      `--apikey":"": NEEDLEONE" ${VIS} rest`,
      `-api_key":"": NEEDLEONE" ${VIS} rest`,
      `-token":"": NEEDLEONE" ${VIS} rest`,
      `-password":"": NEEDLEONE" ${VIS} rest`,
      `-apikey':'': NEEDLEONE' ${VIS} rest`,
      `-apikey":"x": NEEDLEONE" ${VIS} rest`,
      `-apikey":""= NEEDLEONE" ${VIS} rest`,
      `--"apikey":"": NEEDLEONE" ${VIS} rest`,
      `-apikey" : "": NEEDLEONE" ${VIS} rest`,
      `-apikey"="x"= NEEDLEONE" ${VIS} rest`,
      `-apikey"=> "x": NEEDLEONE" ${VIS} rest`,
      `-apikey"->"x": NEEDLEONE" ${VIS} rest`,
      `-apikey" :x": NEEDLEONE" ${VIS} rest`,
      `-apikey":"" : NEEDLEONE" ${VIS} rest`,
      `-apikey":"" , NEEDLEONE" ${VIS} rest`,
      // controls: no closing token (NEEDLEONE shows), backtick,
      // no-space glue, spaced definite CLI value
      `-apikey":"": NEEDLEONE ${VIS} rest`,
      "-apikey`:``: NEEDLEONE` " + VIS + " rest",
      `-apikey":"":NEEDLEONE" ${VIS} rest`,
      `--apikey ":"": NEEDLEONE" ${VIS} rest`,
    ]) {
      const stripped = stripPreviewSecrets(text);
      for (let i = 0; i <= text.length; i++) {
        const out = [];
        const f = createPreviewFilter((t) => out.push(t));
        f.push(text.slice(0, i));
        f.push(text.slice(i));
        f.end();
        assert.equal(out.join(""), stripped,
          `split ${i}: ${text} stream=${out.join("")}`);
      }
      for (const size of [1, 7, 20, 32, 64, 0]) {
        assert.equal(run(text, size), stripped,
          `chunk${size}: ${text} stream=${run(text, size)}`);
      }
    }
    // Over-cap separator-start spans: inner value first, span
    // terminator (or its absence at end) resolves the rest.
    const H = "NEEDLEONE".repeat(300);
    for (const text of [
      `-apikey":"": ${H}" ${VIS} rest`,
      `-apikey":"": ${H} ${VIS} rest`,
      `--"apikey":"": ${H}" ${VIS} rest`,
      `-apikey":"x": ${H}" ${VIS} rest`,
      `-apikey":x": ${H}" ${VIS} rest`,
      `-apikey":"x" ${H}" ${VIS} rest`,
      `-apikey":${H}" ${VIS} rest`,
      `-apikey":${H} ${VIS} rest`,
      `-apikey":"${H}": NEEDLEONE" ${VIS} rest`,
    ]) agree(text, [1, 7, 64, 0]);
    // (3) Separator-glued junk over-cap inner: the assignment
    // head strip shows (keyword word in quoted junk + quote +
    // separator) must not be discarded with the redaction.
    // All separator glues x inner forms, keyword words, and
    // inner lengths around the cap threshold.
    const P = PAIR.repeat(300);
    for (const glue of ["':", "'=", "':=", "'->", "'=>", "'::",
        "'==", "': =", "' :", ":", "="]) {
      for (const inner of [
        `--token "alpha ${P} "`, `Bearer "alpha ${P} "`,
        `password="alpha ${P} "`, `token="alpha ${P} "`,
        `--token alpha${P}`, `Bearer alpha${P}`,
        `password=alpha${P}`,
      ]) {
        agree(`pre x='beta ${SEC} ${glue}${inner} ${VIS} rest`,
          [7, 64]);
      }
    }
    for (const word of ["OUTERSECRETVALUE", "OUTERPASSWORDVALUE",
        "OUTERTOKENVALUE", "OUTERAPIKEYVALUE", "OUTERBEARERVALUE",
        "OUTERAUTHORIZATIONVALUE", "OUTERCREDENTIALVALUE"]) {
      const text =
        `pre x='beta ${word} ':--token "alpha ${P} " ${VIS} rest`;
      const stripped = stripPreviewSecrets(text);
      for (const size of [1, 7, 64, 0]) {
        assert.equal(run(text, size).includes(word),
          stripped.includes(word), `${word} chunk${size}`);
      }
    }
    for (const reps of [0, 50, 100, 130, 140, 150, 200, 300]) {
      agree("pre x='beta " + SEC + " ':--token \"alpha " +
        PAIR.repeat(reps) + `" ${VIS} rest`, [1, 7, 64, 0]);
    }
    // (2) Repeated governing-context chain must not re-walk
    // quadratically per drain (was 6.5-13.7s at x100, 20s at
    // x200; parent ~0.35s). Generous bound, exact output.
    const unit = `Bearer ",token="beta x "--token "alpha y " `;
    run(unit.repeat(5), 64); // warm up JIT / regex compile
    for (const [reps, size] of [[100, 64], [100, 0], [200, 64]]) {
      const text = unit.repeat(reps) + VIS;
      const started = Date.now();
      const joined = run(text, size);
      const elapsed = Date.now() - started;
      assert.equal(joined, stripPreviewSecrets(text),
        `perf x${reps} chunk${size} output`);
      assert.ok(elapsed < 4000,
        `perf x${reps} chunk${size}: ${elapsed}ms`);
    }
  });
  it("preview fix21: separator-start scheme inner, glued Bearer", () => {
    const PAIR = "PAIRHIDDENVALUE";
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of ["NEEDLEONE", PAIR, SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // (1) Separator-start span whose inner value is a scheme +
    // quoted pair: strip's span grammar nests the scheme pair,
    // so the pair content and NEEDLEONE hide until the span
    // terminator. Over the cap the post-inner span scan used to
    // close at the pair opening and preview the pair whole.
    for (const reps of [130, 134, 140, 300]) {
      for (const scheme of ["Bearer", "Basic", "Digest", "Token"]) {
        agree(`-apikey":"": ${scheme} "${PAIR.repeat(reps)}" ` +
          `NEEDLEONE" ${VIS} rest`, [1, 7, 64, 0]);
      }
    }
    const P = PAIR.repeat(140);
    for (const text of [
      `--apikey":"": Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `-token":"": Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `--"apikey":"": Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `--'apikey":"": Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `-apikey":"x": Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `-apikey""= Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      `-apikey":"":Bearer "${P}" NEEDLEONE" ${VIS} rest`,
      // tails: no NEEDLEONE, no span terminator, end at pair close
      `-apikey":"": Bearer "${P}" ${VIS} rest`,
      `-apikey":"": Bearer "${P}" NEEDLEONE ${VIS} rest`,
      `-apikey":"": Bearer "${P}"`,
      // controls: inner CLI / assignment / unquoted scheme forms
      `-apikey":"": --token "${P}" NEEDLEONE" ${VIS} rest`,
      `-apikey":"": token="${P}" NEEDLEONE" ${VIS} rest`,
      `-apikey":"": Bearer ${P} NEEDLEONE" ${VIS} rest`,
    ]) agree(text, [1, 7, 64, 0]);
    // (2) Keyword glued to Bearer by a hyphen run: strip's
    // Bearer pattern matches after the hyphens, but the hold
    // extension did not, so the head emitted alone and the
    // token previewed whole. Exact strip equality, every
    // key / glue / case, plus over-cap token and quoted forms.
    for (const key of ["api_key", "token", "password", "secret",
        "authorization", "access_token", "x"]) {
      for (const glue of ["--", "---"]) {
        for (const bearer of ["Bearer", "bearer"]) {
          const text = `${key}${glue}${bearer} ${SEC} rest`;
          for (const size of [1, 7, 64, 0]) {
            assert.equal(run(text, size), stripPreviewSecrets(text),
              `chunk${size}: ${text} stream=${run(text, size)}`);
          }
        }
      }
    }
    const glued = `api_key--Bearer ${SEC} rest`;
    for (let i = 0; i <= glued.length; i++) {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      f.push(glued.slice(0, i));
      f.push(glued.slice(i));
      f.end();
      assert.equal(out.join(""), stripPreviewSecrets(glued),
        `split ${i}: stream=${out.join("")}`);
    }
    agree(`api_key--Bearer ${PAIR.repeat(300)} rest`, [1, 7, 64, 0]);
    agree(`api_key--bearer "${PAIR.repeat(300)}" ${VIS} rest`,
      [1, 7, 64, 0]);
    agree(`token---Bearer ${PAIR.repeat(300)} ${VIS} rest`,
      [1, 7, 64, 0]);
    agree(`api_key--Bearer Bearer "${P}" ${VIS} rest`, [1, 7, 64, 0]);
  });
  it("preview fix22: long separator run, one-pair span, pair perf", () => {
    const SEC = "OUTERSECRETVALUE";
    const VIS = "VISIBLETAIL";
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of ["FIRSTPAIR", "SECONDPAIR", "NEEDLEONE",
            SEC, VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    // (1) Long separator / segment run glued to Bearer: the
    // flag-tail hold emits the segment before the run, leaving
    // a bare hyphen run + Bearer whose extension / over-cap
    // parse must still read as a Bearer context, at every
    // chunk alignment. Exact strip equality.
    for (const n of [1530, 1900, 2100]) {
      const text = `api_key${"-".repeat(n)}Bearer ${SEC} ${VIS}`;
      for (const size of [0, 512, 64, 7]) {
        assert.equal(run(text, size), stripPreviewSecrets(text),
          `hyphens x${n} chunk${size}`);
      }
    }
    for (const text of [
      `well${"-".repeat(1900)}Bearer ${SEC} ${VIS}`,
      `${"x--".repeat(700)}Bearer ${SEC} ${VIS}`,
      `api_key${"-".repeat(1900)}bearer ${SEC} ${VIS}`,
      `api_key${"-".repeat(1900)}Bearer "${SEC}" ${VIS}`,
      `api_key${"-_".repeat(950)}Bearer ${SEC} ${VIS}`,
      `api_key${"-x".repeat(950)}-Bearer ${SEC} ${VIS}`,
      `api_key${"-".repeat(1900)}Bearer ${"z".repeat(3000)} ${VIS}`,
    ]) {
      for (const size of [0, 512, 64, 7]) {
        assert.equal(run(text, size), stripPreviewSecrets(text),
          `chunk${size}: ${text.slice(0, 40)}`);
      }
    }
    // (2) Pair-span grammar nests ONE designated pair: after
    // a scheme / --token / content-start pair, the next pair
    // opening closes the span (second pair + NEEDLEONE show
    // in the separator-start form; the glued token hides and
    // NEEDLEONE shows in the designated form). A non-scheme
    // CLI pair is not a designated pair and closes the span
    // at its opening. Assignment pairs are an earlier strip
    // pattern: they repeat, and neither consume nor need the
    // designated allowance.
    const X = "x".repeat(2100);
    const Y = "y".repeat(60);
    const firsts = {
      bearer: `Bearer "FIRSTPAIR ${X}"`,
      cliToken: `--token "FIRSTPAIR ${X}"`,
      cliPass: `--password "FIRSTPAIR ${X}"`,
      basic: `Basic "FIRSTPAIR ${X}"`,
      assign: `password="FIRSTPAIR ${X}"`,
      start: `"FIRSTPAIR ${X}"`,
    };
    const seconds = {
      bearer: `Bearer "SECONDPAIR ${Y}"`,
      cliToken: `--token "SECONDPAIR ${Y}"`,
      cliPass: `--password "SECONDPAIR ${Y}"`,
      basic: `Basic "SECONDPAIR ${Y}"`,
      assign: `password="SECONDPAIR ${Y}"`,
    };
    for (const outer of [
      (a, b) => `-apikey":"": ${a} ${b} NEEDLEONE" ${VIS}`,
      (a, b) => `--"api_key " ${a} ${b} NEEDLEONE" ${VIS}`,
    ]) {
      for (const first of Object.values(firsts)) {
        for (const second of Object.values(seconds)) {
          agree(outer(first, second), [0, 64]);
        }
      }
    }
    agree(`-apikey":"": Bearer "FIRSTPAIR ${X}" ` +
      `Bearer "SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`, [1]);
    // Cap crosses inside the second pair; junk between pairs.
    agree(`-apikey":"": Bearer "FIRSTPAIR short" ` +
      `Bearer "SECONDPAIR ${X}" NEEDLEONE" ${VIS}`, [0, 64, 7, 1]);
    agree(`--"api_key " Bearer "FIRSTPAIR short" ` +
      `--token "SECONDPAIR ${X}" NEEDLEONE" ${VIS}`, [0, 64, 7]);
    agree(`-apikey":"": Bearer "FIRSTPAIR ${X}" some junk words ` +
      `Bearer "SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`, [0, 64, 7]);
    // Repeated small inner pairs: assignment pairs repeat
    // inside the span (NEEDLEONE hides, as strip reads it);
    // scheme pairs close the span at the second pair and the
    // rest resolves as ordinary text, in linear time.
    for (const outer of ['-apikey":"": ', '--"api_key " ']) {
      agree(`${outer}${'password="abc" '.repeat(50)}NEEDLEONE" ${VIS}`,
        [64, 7]);
      agree(`${outer}${'password="abc"'.repeat(50)} NEEDLEONE" ${VIS}`,
        [64, 7]);
    }
    run(`-apikey":"": ${'Bearer "abc" '.repeat(5)}NEEDLEONE" ${VIS}`,
      64); // warm up JIT / regex compile
    for (const reps of [500, 1000, 2000]) {
      const text = `-apikey":"": ${'Bearer "abc" '.repeat(reps)}` +
        `NEEDLEONE" ${VIS}`;
      const started = Date.now();
      const joined = run(text, 64);
      const elapsed = Date.now() - started;
      assert.equal(joined.includes("NEEDLEONE"),
        stripPreviewSecrets(text).includes("NEEDLEONE"),
        `scheme pairs x${reps} NEEDLEONE`);
      assert.ok(joined.includes(VIS), `scheme pairs x${reps} visible`);
      assert.ok(elapsed < 4000, `scheme pairs x${reps}: ${elapsed}ms`);
    }
  });
  it("preview fix23: separator-start consumed pair, second pair", () => {
    const VIS = "VISIBLETAIL";
    const run = (text, size) => {
      const out = [];
      const f = createPreviewFilter((t) => out.push(t));
      if (size === 0) f.push(text);
      else {
        for (let i = 0; i < text.length; i += size) {
          f.push(text.slice(i, i + size));
        }
      }
      f.end();
      return out.join("");
    };
    const agree = (text, sizes) => {
      const stripped = stripPreviewSecrets(text);
      for (const size of sizes) {
        const joined = run(text, size);
        for (const needle of ["FIRSTPAIR", "SECONDPAIR", "NEEDLEONE",
            VIS]) {
          assert.equal(joined.includes(needle), stripped.includes(needle),
            `${needle} chunk${size}: ${text.slice(0, 60)} ` +
            `strip=${stripped.slice(0, 100)} stream=${joined.slice(0, 100)}`);
        }
      }
    };
    const Y = "y".repeat(60);
    // Canonical: separator-start content is consumed by the
    // assignment reparse first, then the span reparses over
    // the remainder and closes at the second (non-scheme)
    // pair opening; strip's later CLI pattern then redacts
    // the token glued to that closing token, so SECONDPAIR
    // hides while NEEDLEONE shows. Over the cap (first
    // content >= 1908) the stream previewed SECONDPAIR.
    const canonical = (n) => `--"api_key " :Bearer ` +
      `"FIRSTPAIR ${"x".repeat(n)}" --password ` +
      `"SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`;
    for (const size of [0, 1, 7, 64]) {
      const joined = run(canonical(2100), size);
      assert.ok(!joined.includes("SECONDPAIR"), `canonical chunk${size}`);
      assert.ok(joined.includes("NEEDLEONE"), `canonical chunk${size}`);
      assert.ok(joined.includes(VIS), `canonical chunk${size}`);
    }
    // Cap threshold both sides, both outers: the plain
    // designated first pair (Bearer directly) already had
    // the glued-token reparse; the separator-start first
    // pair must match it exactly.
    for (const n of [1907, 1908, 2100]) {
      const X = "x".repeat(n);
      agree(canonical(n), [0, 64, 7]);
      agree(`--"api_key " Bearer "FIRSTPAIR ${X}" --password ` +
        `"SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`, [0, 64, 7]);
    }
    // First-prefix matrix: separator-start forms trigger
    // the consumed-pair reading; plain / punctuated Bearer
    // and colon+junk forms are the parity controls.
    const X = "x".repeat(2100);
    const firsts = [
      `:Bearer "FIRSTPAIR ${X}"`, `: Bearer "FIRSTPAIR ${X}"`,
      `=Bearer "FIRSTPAIR ${X}"`, `::Bearer "FIRSTPAIR ${X}"`,
      `-> Bearer "FIRSTPAIR ${X}"`, `:Basic "FIRSTPAIR ${X}"`,
      `:token "FIRSTPAIR ${X}"`, `: "FIRSTPAIR ${X}"`,
      `Bearer "FIRSTPAIR ${X}"`, `(Bearer "FIRSTPAIR ${X}"`,
      `-Bearer "FIRSTPAIR ${X}"`, `;Bearer "FIRSTPAIR ${X}"`,
      `,Bearer "FIRSTPAIR ${X}"`, `:junk Bearer "FIRSTPAIR ${X}"`,
    ];
    const seconds = [
      `--password "SECONDPAIR ${Y}"`, `--api_key "SECONDPAIR ${Y}"`,
      `"SECONDPAIR ${Y}"`, `junk "SECONDPAIR ${Y}"`,
      `--token "SECONDPAIR ${Y}"`, `Bearer "SECONDPAIR ${Y}"`,
      `password="SECONDPAIR ${Y}"`,
    ];
    for (const first of firsts) {
      for (const second of seconds) {
        agree(`--"api_key " ${first} ${second} NEEDLEONE" ${VIS}`,
          [0, 64]);
      }
    }
    // Single-quote and backtick outers, separator-start and
    // plain first pair alike.
    for (const q of ["'", "`"]) {
      for (const first of [`:Bearer ${q}FIRSTPAIR ${X}${q}`,
          `Bearer ${q}FIRSTPAIR ${X}${q}`]) {
        for (const second of [`--password ${q}SECONDPAIR ${Y}${q}`,
            `${q}SECONDPAIR ${Y}${q}`]) {
          agree(`--${q}api_key ${q} ${first} ${second} ` +
            `NEEDLEONE${q} ${VIS}`, [0, 64, 7]);
        }
      }
    }
    // Glued tail after the span closing token hides under
    // the same CLI reparse; a bare-adjacent outer (no space
    // head) has no reparse and SECONDPAIR shows, as strip.
    agree(`--"api_key " :Bearer "FIRSTPAIR ${X}" NEEDLEONE"${VIS} rest`,
      [0, 64, 7]);
    agree(`--api_key" :Bearer "FIRSTPAIR ${X}" --password ` +
      `"SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`, [0, 64]);
    agree(`-apikey":"": Bearer "FIRSTPAIR ${X}" --password ` +
      `"SECONDPAIR ${Y}" NEEDLEONE" ${VIS}`, [0, 64]);
    // Assignment pairs repeat inside the span in linear
    // time: dead inner contexts must not rescan the whole
    // retained tail at every pair boundary.
    run(`-apikey":"": ${'password="abc" '.repeat(5)}NEEDLEONE" ${VIS}`,
      64); // warm up JIT / regex compile
    const text = `-apikey":"": ${'password="abc" '.repeat(8000)}` +
      `NEEDLEONE" ${VIS}`;
    const started = Date.now();
    const joined = run(text, 64);
    const elapsed = Date.now() - started;
    assert.equal(joined.includes("NEEDLEONE"),
      stripPreviewSecrets(text).includes("NEEDLEONE"),
      "assignment pairs x8000 NEEDLEONE");
    assert.ok(joined.includes(VIS), "assignment pairs x8000 visible");
    assert.ok(elapsed < 4000, `assignment pairs x8000: ${elapsed}ms`);
  });
  it("ordinary prose mentioning secrets still previews whole", () => {
    const out = [];
    const f = createPreviewFilter((t) => out.push(t));
    f.push("the secret of a good password is length, bearer of news");
    f.end();
    assert.equal(out.join(""), "the secret of a good password is length, bearer of news");
    const out2 = [];
    const f2 = createPreviewFilter((t) => out2.push(t));
    for (const ch of "the secretary keeps tokens, tokenize the passwords, bearer of news") {
      f2.push(ch);
    }
    f2.end();
    assert.equal(out2.join(""),
      "the secretary keeps tokens, tokenize the passwords, bearer of news");
    // compound-key names mentioned in prose, hyphenated words and a
    // non-secret CLI flag all preview whole, char by char
    const prose = "the well-known secretary said the dbPassword field and " +
      "myApiKey rotation policy are documented, --help is available";
    const out3 = [];
    const f3 = createPreviewFilter((t) => out3.push(t));
    for (const ch of prose) f3.push(ch);
    f3.end();
    assert.equal(out3.join(""), prose);
    // glued / dotted key names mentioned in prose, a non-secret
    // dotted flag and a secretary flag all preview whole
    const prose2 = "the PGPASSWORD field and passwordhash column and " +
      "api.key setting are documented, --api.version and --secretary " +
      "are flags, the secretary keeps the tokenvalue policy";
    const out4 = [];
    const f4 = createPreviewFilter((t) => out4.push(t));
    for (const ch of prose2) f4.push(ch);
    f4.end();
    assert.equal(out4.join(""), prose2);
    // whitespace flag + non-secret key, a list item, a quoted code
    // word and a non-secret quoted value mentioning a keyword all
    // preview whole, char by char
    const prose3 = "run -- version and -- secretary Jane, - item one, " +
      '-- `code` sample, note="alpha password bravo" documented';
    const out5 = [];
    const f5 = createPreviewFilter((t) => out5.push(t));
    for (const ch of prose3) f5.push(ch);
    f5.end();
    assert.equal(out5.join(""), prose3);
  });
});

// ── both chat routes e2e: preview + stop handler placement ──
function buildApp(runMacro) {
  const app = express();
  app.use(express.json());
  app.use((req, _s, next) => { req.user = { id: "u1" }; next(); });
  registerChatRoutes(app, {
    STATE: { __chicken3: { streamingEnabled: true }, sessions: new Map() },
    makeCtx: () => ({}),
    runMacro,
    enforceRequestInvariants: (_r, b) => b,
    enforceEthosInvariant: () => {},
    uid: (p) => `${p}_t`,
    kernelTick: () => {},
    uiJson: (res, body) => res.json(body),
    _withAck: (x) => x,
    _extractReply: (x) => x,
    clamp: (n, lo, hi) => Math.min(hi, Math.max(lo, n)),
    nowISO: () => new Date().toISOString(),
    saveStateDebounced: () => {},
    ETHOS_INVARIANTS: {},
    validate: () => (_q, _s, next) => next(),
    perEndpointRateLimit: () => (_q, _s, next) => next(),
    requireAuth: () => (req, _s, next) => { req.user = { id: "u1" }; next(); },
  });
  return app;
}
async function post(app, path, body = { message: "hi" }) {
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify(body),
    });
    return await res.text();
  } finally { server.close(); }
}

describe("chat routes stream stop/preview placement", () => {
  for (const path of ["/api/chat", "/api/chat/stream"]) {
    it(`${path}: ctx carries chatSignal + filtered preview, final still lands`, async () => {
      let sawSignal = null;
      const text = await post(buildApp(async (_d, _n, _b, ctx) => {
        sawSignal = ctx.chatSignal;
        assert.equal(typeof ctx.chatToken, "function", "chatToken wired");
        ctx.chatToken("Draft [TOOL_");
        ctx.chatToken('CALL: {"tool":"x"}] answer sk-1234567890abcdef');
        return { ok: true, reply: "Final answer.", answer: "Final answer." };
      }), path);
      assert.ok(sawSignal && typeof sawSignal.aborted === "boolean", "chatSignal wired");
      assert.ok(!text.includes("TOOL_CALL"), text);
      assert.ok(!text.includes("sk-1234"), text);
      assert.ok(text.includes("Draft"), text);
      assert.ok(text.includes("Final answer."), text);
    });
  }
  it("/api/chat/stream: client disconnect aborts ctx.chatSignal mid-turn", async () => {
    let aborted = null;
    const app = buildApp(async (_d, _n, _b, ctx) => {
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 3000);
        ctx.chatSignal?.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
      });
      aborted = ctx.chatSignal?.aborted;
      return { ok: true, reply: "late" };
    });
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    try {
      const { port } = server.address();
      const ac = new AbortController();
      const p = fetch(`http://127.0.0.1:${port}/api/chat/stream`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "hi" }), signal: ac.signal,
      }).then((r) => r.text()).catch(() => "");
      await new Promise((r) => setTimeout(r, 150));
      ac.abort();
      await p;
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(aborted, true);
    } finally { server.close(); }
  });
});

describe("chat-agent stream route", () => {
  it("body completion does not abort the loop; preview + done land", async () => {
    const app = express();
    app.use(express.json());
    mountChatAgentStream({
      app,
      auth: (req, _s, next) => { req.user = { id: "u1" }; next(); },
      runMacro: async () => ({ ok: true }),
      lensActions: new Map(),
      runLoop: async ({ opts }) => {
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(opts.signal.aborted, false, "req close must not abort");
        opts.onPreview("Draft answer");
        return { ok: true, answer: "Final answer.", turns: 1, toolCalls: [], artifacts: [] };
      },
    });
    const text = await post(app, "/api/chat-agent/stream");
    assert.ok(text.includes("Draft answer"), text);
    assert.ok(text.includes("Final answer."), text);
  });
});

// ── agent loop stop checks ──
const toolText = (calls) => calls.map((c) =>
  `[TOOL_CALL: ${JSON.stringify(c)}]`).join("\n");
function lensMap(counter, onCall) {
  return new Map([["probe.ping", async () => {
    counter.n++; onCall?.(); return { ok: true, result: "pong" };
  }]]);
}
const ping = (n) => ({ tool: "run_lens_action",
  params: { domain: "probe", action: "ping", params: { n } } });

describe("agent loop stop before tool batch / per call", () => {
  it("abort during brain round: no tool in the batch runs", async () => {
    const counter = { n: 0 };
    const ac = new AbortController();
    const r = await runAgentLoop({
      db: new Database(":memory:"), userId: "u1", message: "ping it",
      runMacro: async () => ({ ok: true }), lensActions: lensMap(counter), history: [],
      opts: { signal: ac.signal, brainChat: async () => {
        ac.abort();
        return { ok: true, text: toolText([ping(1), ping(2)]) };
      } },
    });
    assert.equal(counter.n, 0);
    assert.equal(r.error, "stopped");
  });
  it("abort during first tool: second call in batch never runs", async () => {
    const counter = { n: 0 };
    const ac = new AbortController();
    const r = await runAgentLoop({
      db: new Database(":memory:"), userId: "u1", message: "ping twice",
      runMacro: async () => ({ ok: true }),
      lensActions: lensMap(counter, () => ac.abort()), history: [],
      opts: { signal: ac.signal,
        brainChat: async () => ({ ok: true, text: toolText([ping(1), ping(2)]) }) },
    });
    assert.equal(counter.n, 1);
    assert.equal(r.error, "stopped");
  });
  it("continuation brain call carries signal + onDelta preview", async () => {
    const ac = new AbortController();
    const preview = [];
    const seen = [];
    let calls = 0;
    const r = await runAgentLoop({
      db: new Database(":memory:"), userId: "u1", message: "explain at length",
      runMacro: async () => ({ ok: true }), lensActions: new Map(), history: [],
      opts: { signal: ac.signal, surface: "chat",
        onPreview: (t) => preview.push(t),
        brainChat: async ({ opts }) => {
          calls++;
          seen.push({ signal: opts?.signal, onDelta: typeof opts?.onDelta });
          if (calls === 1) {
            opts?.onDelta?.("First part ");
            return { ok: true, text: "First part of the answer that keeps going and", doneReason: "length" };
          }
          opts?.onDelta?.("continues here.");
          return { ok: true, text: " continues here.", doneReason: "stop" };
        } },
    });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
    assert.ok(calls >= 2, "continuation ran");
    for (const s of seen) {
      assert.equal(s.signal, ac.signal, "every brain call gets the stop signal");
      assert.equal(s.onDelta, "function", "every brain call gets onDelta");
    }
    assert.ok(preview.join("").includes("continues"), preview.join(""));
  });
});

// ── internal mega/hyper hides like every tier ──
describe("internal visibility consistency", () => {
  it("visibility=internal / scope=system hide mega and hyper too", () => {
    for (const tier of ["mega", "hyper", "standard", undefined]) {
      assert.equal(isHiddenSystemDtu({ id: "1", tier, visibility: "internal", source: "user" }), true, `${tier} internal`);
      assert.equal(isHiddenSystemDtu({ id: "2", tier, scope: "system", source: "user" }), true, `${tier} system scope`);
      assert.equal(isSearchHiddenDtu({ id: "3", tier, visibility: "internal" }), true, `${tier} search internal`);
    }
    // mega/hyper still exempt from the system-SOURCE filter alone
    assert.equal(isHiddenSystemDtu({ id: "4", tier: "mega", source: "system.evolution" }), false);
    assert.equal(isHiddenSystemDtu({ id: "5", tier: "hyper", source: "consolidation" }), false);
  });
});

// ── prompt slimming reachability ──
describe("prompt slimming reachability", () => {
  it("every AGENT_TOOL_NAMES entry appears under some ask", () => {
    const asks = [
      "what is the capital of France?",
      "browse this website and click through it",
      "browse_url https://example.com and read it",
      "use conkay to solve this engineering problem",
      "conkay build a shelf, edit it, size it, make it, measured uncertainty",
      "show me the conkay ir schema, solver list and engine list, compile a brief",
      "run the authored tool I saved earlier",
      "generate an image and draw art, make a 3d mesh model of it",
      "weather news price exchange earthquake recall air quality",
      "write up a document report file and export it, read this zip archive file",
      "connect an mcp external tool connector and invoke a capability",
      "open a file on my computer desktop",
      "start a long task in the background overnight and check the job later",
      "run python code script program, expert deep dive research thoroughly",
      "list recipes and run a recipe calculation conversion",
      "design a steel shelf bracket beam that holds 40 lb, materials please",
      "search the web, compute this, search my dtus, textbook lookup, create a dtu",
      "list lens actions, find lens actions, run a lens action",
    ];
    const env = { CONCORD_POD_JOBS: "1" };
    const blocks = asks.map((message) => selectToolSchemaBlock({ message, role: "founder", env }));
    blocks.push(selectToolSchemaBlock({ message: "hi", role: "founder", env, surface: "conkay" }));
    blocks.push(selectToolSchemaBlock({ message: "hi", role: "founder", env, openBuildId: "b1" }));
    const missing = AGENT_TOOL_NAMES.filter(
      (t) => !blocks.some((b) => b.includes(`- ${t}:`)));
    assert.deepEqual(missing, [], `unreachable tools: ${missing.join(", ")}`);
  });
});

// ── maintenance scheduler starvation ──
describe("maintenance scheduler paging past refused", () => {
  it("more refused agreements than limit do not starve a rollable one", () => {
    const db = new Database(":memory:");
    const org = createOrgAccount(db, { ownerUserId: "owner1", name: "Acme",
      kind: "business", billingMode: "concord_direct" });
    assert.equal(org.ok, true, JSON.stringify(org));
    const quote = createQuote(db, { orgId: org.org.id, actorId: "owner1", lines: [
      { kind: "service", description: "Maintenance x12", amountCents: 240000, months: 12 }] });
    assert.equal(quote.ok, true, JSON.stringify(quote));
    const ins = db.prepare(`INSERT INTO commercial_service_agreements
      (id, org_id, quote_id, monthly_cents, included_minutes_per_month,
       bank_cap_minutes, max_active_requests, available_minutes, term_months,
       start_period, current_period, end_period, status)
      VALUES (?, ?, ?, 20000, 60, 180, 2, 60, 12, ?, ?, ?, 'active')`);
    // 5 unpaid (refused: maintenance_payment_required), oldest first
    for (let i = 0; i < 5; i++) {
      ins.run(`refused_${i}`, org.org.id, quote.quote.id,
        "2025-01", "2025-01", "2025-12");
    }
    // 1 rollable (no quote = legacy paid scope unknown, rolls)
    ins.run("good_1", org.org.id, null, "2026-01", "2026-02", "2026-12");
    const out = runMaintenanceRolloverCycle(db, { now: "2026-03-10T00:00:00Z", limit: 2 });
    assert.equal(out.ok, true, JSON.stringify(out));
    const good = db.prepare(
      "SELECT current_period FROM commercial_service_agreements WHERE id = 'good_1'").get();
    assert.equal(good.current_period, "2026-03",
      `rollable agreement starved: ${JSON.stringify(out)}`);
    assert.ok(out.rolled >= 1, JSON.stringify(out));
  });

  function seed({ refused = 0, good = 0, ended = 0 } = {}) {
    const db = new Database(":memory:");
    const org = createOrgAccount(db, { ownerUserId: "owner1", name: "Acme",
      kind: "business", billingMode: "concord_direct" });
    const quote = createQuote(db, { orgId: org.org.id, actorId: "owner1", lines: [
      { kind: "service", description: "Maintenance x12", amountCents: 240000, months: 12 }] });
    const ins = db.prepare(`INSERT INTO commercial_service_agreements
      (id, org_id, quote_id, monthly_cents, included_minutes_per_month,
       bank_cap_minutes, max_active_requests, available_minutes, term_months,
       start_period, current_period, end_period, status)
      VALUES (?, ?, ?, 20000, 60, 180, 2, 60, 12, ?, ?, ?, 'active')`);
    const pad = (i) => String(i).padStart(5, "0");
    db.transaction(() => {
      for (let i = 0; i < refused; i++) {
        ins.run(`refused_${pad(i)}`, org.org.id, quote.quote.id,
          "2025-01", "2025-01", "2025-12");
      }
      for (let i = 0; i < ended; i++) {
        ins.run(`ended_${pad(i)}`, org.org.id, null,
          "2025-01", "2025-12", "2025-12");
      }
      for (let i = 0; i < good; i++) {
        ins.run(`good_${pad(i)}`, org.org.id, null,
          "2026-01", "2026-02", "2026-12");
      }
    })();
    const period = (id) => db.prepare(
      "SELECT current_period FROM commercial_service_agreements WHERE id = ?")
      .get(id)?.current_period;
    return { db, period, ins, org };
  }

  it("over 1000 refused: persisted keyset cursor reaches rollable next cycle", () => {
    const { db, period } = seed({ refused: 1005, good: 1 });
    const first = runMaintenanceRolloverCycle(db,
      { now: "2026-03-10T00:00:00Z", limit: 2 });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.rolled, 0, JSON.stringify(first));
    assert.equal(period("good_00000"), "2026-02");
    // cursor is persisted in the DB (survives process restart), not memory
    const cursor = db.prepare(
      "SELECT cursor_period, cursor_id FROM commercial_maintenance_cursor WHERE id = 1").get();
    assert.ok(cursor?.cursor_id, "cursor row persisted after scan-capped cycle");
    const second = runMaintenanceRolloverCycle(db,
      { now: "2026-03-10T00:00:00Z", limit: 2 });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(period("good_00000"), "2026-03",
      `rollable behind >1000 refused starved: ${JSON.stringify(second)}`);
  });

  it("keyset paging does not skip the agreement after a rolled one", () => {
    // Order: refused, good0, good1, good2 — limit 2. OFFSET paging
    // skipped good1 (good0 leaving the set shifted every later row).
    const { db, period } = seed({ refused: 1, good: 3 });
    const out = runMaintenanceRolloverCycle(db,
      { now: "2026-03-10T00:00:00Z", limit: 2 });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(period("good_00000"), "2026-03");
    assert.equal(period("good_00001"), "2026-03",
      `good_00001 skipped: ${JSON.stringify(out)}`);
    assert.equal(period("good_00002"), "2026-02", "limit still bounds rolls");
  });

  it("agreement behind the persisted cursor rolls on the wrap pass", () => {
    const { db, period, ins, org } = seed({ refused: 1, good: 3 });
    const first = runMaintenanceRolloverCycle(db,
      { now: "2026-03-10T00:00:00Z", limit: 2 });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.ok(first.cursor?.id, "cursor persisted mid-queue");
    // New rollable agreement whose key sits behind the cursor.
    ins.run("good_early", org.org.id, null, "2025-06", "2025-06", "2026-12");
    const second = runMaintenanceRolloverCycle(db,
      { now: "2026-03-10T00:00:00Z", limit: 2 });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(period("good_00002"), "2026-03");
    assert.equal(period("good_early"), "2026-03",
      `behind-cursor agreement starved: ${JSON.stringify(second)}`);
  });

  it("ended agreements are excluded in SQL, not scanned", () => {
    const { db, period } = seed({ ended: 3, good: 1 });
    const out = runMaintenanceRolloverCycle(db,
      { now: "2026-03-10T00:00:00Z", limit: 2 });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(period("good_00000"), "2026-03");
    assert.equal(out.scanned, 1, JSON.stringify(out));
  });
});
