/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  sinon: "resource://testing-common/Sinon.sys.mjs",
  nsJiraLiveFolderProvider: "resource:///modules/zen/JiraLiveFolder.sys.mjs",
  ZenLittleWindow:
    "resource:///modules/zen/littlewindow/ZenLittleWindow.sys.mjs",
});

const SERVER = "https://jira.example.com/jira";

function getJiraProviderForTest(sandbox, options = {}) {
  const mockManager = {
    saveState: sandbox.spy(),
  };

  const instance = new nsJiraLiveFolderProvider({
    id: "test-jira-folder",
    state: { interval: 60, lastFetched: 0, url: SERVER, options },
    manager: mockManager,
  });

  sandbox.stub(instance, "fetch");
  return instance;
}

function jsonResponse(body, extra = {}) {
  return {
    status: 200,
    text: JSON.stringify(body),
    finalUrl: SERVER,
    ...extra,
  };
}

function issue(id, key, project = key.split("-")[0], summary = "Summary") {
  return {
    id: String(id),
    key,
    fields: {
      summary,
      status: { name: "To Do" },
      project: { key: project },
      created: "2024-01-01T00:00:00.000+0000",
    },
  };
}

function stubFetch(instance, issues, total = issues.length) {
  instance.fetch.callsFake(async (url) => {
    if (url.includes("/rest/api/2/myself")) {
      return jsonResponse({ name: "me" });
    }
    return jsonResponse({ issues, total });
  });
}

add_task(async function test_jql_default_options() {
  info("should build the JQL from the default options");
  const sandbox = sinon.createSandbox();
  const instance = getJiraProviderForTest(sandbox);
  stubFetch(instance, []);

  await instance.fetchItems();

  const searchUrl = new URL(instance.fetch.secondCall.args[0]);
  Assert.equal(
    searchUrl.origin + searchUrl.pathname,
    `${SERVER}/rest/api/2/search`,
  );
  const jql = searchUrl.searchParams.get("jql");
  Assert.ok(jql.includes("statusCategory IN (new, indeterminate)"));
  Assert.ok(jql.includes("assignee = currentUser()"));
  Assert.ok(!jql.includes("reporter"), "Should not include reporter");
  Assert.ok(!jql.includes("watcher"), "Should not include watcher");
  Assert.ok(jql.endsWith("ORDER BY created DESC, key ASC"));

  sandbox.restore();
});

add_task(async function test_jql_combined_options() {
  info("should combine owner filters with OR and drop disabled statuses");
  const sandbox = sinon.createSandbox();
  const instance = getJiraProviderForTest(sandbox, {
    assignedMe: true,
    reportedMe: true,
    watching: true,
    inProgress: false,
  });
  stubFetch(instance, []);

  await instance.fetchItems();

  const jql = new URL(instance.fetch.secondCall.args[0]).searchParams.get(
    "jql",
  );
  Assert.ok(
    jql.includes(
      "(assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser())",
    ),
  );
  Assert.ok(jql.includes("statusCategory IN (new)"));
  Assert.ok(!jql.includes("indeterminate"));

  sandbox.restore();
});

add_task(async function test_no_filter() {
  info("should return the no-filter error without any request");
  const sandbox = sinon.createSandbox();

  for (const options of [
    { assignedMe: false },
    { todo: false, inProgress: false },
  ]) {
    const instance = getJiraProviderForTest(sandbox, options);
    const result = await instance.fetchItems();
    Assert.equal(result, "zen-live-folder-jira-no-filter");
    Assert.ok(instance.fetch.notCalled, "Fetch should not be called");
  }

  sandbox.restore();
});

add_task(async function test_items_mapping() {
  info("should map issues to items");
  const sandbox = sinon.createSandbox();
  const instance = getJiraProviderForTest(sandbox);
  stubFetch(instance, [issue(1, "ABC-1", "ABC", "First")]);

  const items = await instance.fetchItems();

  Assert.equal(items.length, 1);
  Assert.equal(items[0].id, "1");
  Assert.equal(items[0].title, "ABC-1 · First");
  Assert.equal(items[0].subtitle, "To Do");
  Assert.equal(items[0].url, `${SERVER}/browse/ABC-1`);
  Assert.ok(items[0].icon, "Should have an icon");
  Assert.ok(!("project" in items[0]), "Should not leak the project");

  sandbox.restore();
});

add_task(async function test_paging_and_dedup() {
  info("should page through results and remove duplicates");
  const sandbox = sinon.createSandbox();
  const instance = getJiraProviderForTest(sandbox);

  instance.fetch.callsFake(async (url) => {
    if (url.includes("/rest/api/2/myself")) {
      return jsonResponse({});
    }
    const startAt = Number(new URL(url).searchParams.get("startAt"));
    if (startAt === 0) {
      return jsonResponse({
        issues: [issue(1, "ABC-1"), issue(2, "ABC-2")],
        total: 3,
      });
    }
    return jsonResponse({
      issues: [issue(2, "ABC-2"), issue(3, "ABC-3")],
      total: 3,
    });
  });

  const items = await instance.fetchItems();

  Assert.deepEqual(items.map((item) => item.id).sort(), ["1", "2", "3"]);
  Assert.equal(instance.fetch.callCount, 3, "myself plus two search pages");

  sandbox.restore();
});

add_task(async function test_hidden_projects() {
  info("should exclude hidden projects in the query and keep them listed");
  const sandbox = sinon.createSandbox();
  const instance = getJiraProviderForTest(sandbox, {
    projectExcludes: ["XYZ", 'A"B'],
  });
  stubFetch(instance, [issue(1, "ABC-1")]);

  const items = await instance.fetchItems();

  Assert.deepEqual(
    items.map((item) => item.id),
    ["1"],
  );
  const jql = new URL(instance.fetch.secondCall.args[0]).searchParams.get(
    "jql",
  );
  Assert.ok(
    jql.includes('project NOT IN ("XYZ", "A\\"B")'),
    "Should exclude the hidden projects and escape quotes",
  );
  const projectMenu = instance.options.find(
    (x) => x.key === "projectExclude" && x.options,
  );
  Assert.deepEqual(
    projectMenu.options.map((x) => [x.value, x.checked]).sort(),
    [
      ['A"B', false],
      ["ABC", true],
      ["XYZ", false],
    ].sort(),
  );

  sandbox.restore();
});

add_task(async function test_no_auth() {
  info("should report no auth for 401, foreign and login redirects");
  const sandbox = sinon.createSandbox();

  const responses = [
    () => ({ status: 401, text: "", finalUrl: SERVER }),
    () => ({
      status: 200,
      text: "{}",
      finalUrl: "https://sso.example.com/login",
    }),
    () => ({
      status: 200,
      text: "<html></html>",
      finalUrl: `${SERVER}/login.jsp`,
    }),
  ];

  for (const response of responses) {
    const instance = getJiraProviderForTest(sandbox);
    instance.fetch.callsFake(async (url) => response(url));
    Assert.equal(
      await instance.fetchItems(),
      "zen-live-folder-jira-no-auth",
      String(response),
    );
  }

  sandbox.restore();
});

add_task(async function test_failed_fetch() {
  info("should report a failed fetch for server and network errors");
  const sandbox = sinon.createSandbox();

  const responses = [
    (url) => ({ status: 429, text: "", finalUrl: url }),
    (url) => ({ status: 403, text: "", finalUrl: url }),
    (url) => ({ status: 200, text: "<html></html>", finalUrl: url }),
  ];
  for (const response of responses) {
    const instance = getJiraProviderForTest(sandbox);
    instance.fetch.callsFake(async (url) => response(url));
    Assert.equal(
      await instance.fetchItems(),
      "zen-live-folder-failed-fetch",
      String(response),
    );
  }

  const instance = getJiraProviderForTest(sandbox);
  instance.fetch.rejects(new Error("network"));
  Assert.equal(await instance.fetchItems(), "zen-live-folder-failed-fetch");

  sandbox.restore();
});

add_task(async function test_invalid_issues() {
  info("should skip invalid issues, and fail only if all are invalid");
  const sandbox = sinon.createSandbox();

  let instance = getJiraProviderForTest(sandbox);
  stubFetch(instance, [issue(1, "ABC-1"), issue(2, "ABC-2", "OTHER")]);
  const items = await instance.fetchItems();
  Assert.deepEqual(
    items.map((item) => item.id),
    ["1"],
    "Should skip an issue whose key does not match its project",
  );

  instance = getJiraProviderForTest(sandbox);
  stubFetch(instance, [issue(2, "ABC-2", "OTHER")]);
  Assert.equal(
    await instance.fetchItems(),
    "zen-live-folder-failed-fetch",
    "Should not return an empty list for unexpected data",
  );

  sandbox.restore();
});

add_task(async function test_constructor_without_options() {
  info("should create the provider from a state without options");
  const instance = new nsJiraLiveFolderProvider({
    id: "test-jira-folder",
    state: { url: SERVER },
    manager: {},
  });

  Assert.deepEqual(instance.serialize().state.options.projectExcludes, []);
});

add_task(async function test_serialize() {
  info("should serialize sets as arrays");
  const sandbox = sinon.createSandbox();
  const instance = getJiraProviderForTest(sandbox, {
    projectExcludes: ["XYZ"],
  });

  const { state } = instance.serialize();

  Assert.deepEqual(state.options.projectExcludes, ["XYZ"]);
  Assert.ok(Array.isArray(state.projects));

  sandbox.restore();
});

add_task(async function test_normalize_server_url() {
  info("should accept only https URLs without user info");

  Assert.equal(
    nsJiraLiveFolderProvider.normalizeServerUrl(" https://jira.example.com/ "),
    "https://jira.example.com",
  );
  Assert.equal(
    nsJiraLiveFolderProvider.normalizeServerUrl(
      "https://jira.example.com:8443/jira/?a=1#b",
    ),
    "https://jira.example.com:8443/jira",
  );

  for (const raw of [
    "http://jira.example.com",
    "https://user:pw@jira.example.com",
    "https://user@jira.example.com",
    "not a url",
    "",
    undefined,
  ]) {
    Assert.throws(
      () => nsJiraLiveFolderProvider.normalizeServerUrl(raw),
      /./,
      `Should reject ${raw}`,
    );
  }
});

function fakeOption(key, { checked = false, value = null } = {}) {
  return {
    getAttribute: (name) =>
      ({ "option-key": key, "option-value": value })[name] ?? null,
    hasAttribute: (name) => name === "checked" && checked,
  };
}

add_task(async function test_option_trigger() {
  info("should update the filters and hidden projects from the menu");
  const sandbox = sinon.createSandbox();
  const instance = getJiraProviderForTest(sandbox);
  sandbox.stub(instance, "refresh");

  instance.onOptionTrigger(fakeOption("reportedMe", { checked: true }));
  Assert.equal(instance.state.options.reportedMe, true);

  instance.onOptionTrigger(fakeOption("todo", { checked: false }));
  Assert.equal(instance.state.options.todo, false);

  instance.onOptionTrigger(
    fakeOption("projectExclude", { checked: false, value: "ABC" }),
  );
  Assert.ok(instance.state.options.projectExcludes.has("ABC"));

  instance.onOptionTrigger(
    fakeOption("projectExclude", { checked: true, value: "ABC" }),
  );
  Assert.ok(!instance.state.options.projectExcludes.has("ABC"));

  const refreshCount = instance.refresh.callCount;
  instance.onOptionTrigger(fakeOption("unknownKey", { checked: true }));
  Assert.equal(instance.refresh.callCount, refreshCount);
  Assert.ok(!("unknownKey" in instance.state.options));

  sandbox.restore();
});

add_task(async function test_no_auth_action_button() {
  info("should open the Jira login page when the user is not signed in");
  const sandbox = sinon.createSandbox();
  const instance = getJiraProviderForTest(sandbox);
  const addTrustedTab = sandbox.spy();
  const win = { gBrowser: { addTrustedTab } };
  instance.manager.window = win;
  sandbox.stub(ZenLittleWindow, "open").returns(false);

  await instance.onActionButtonClick("zen-live-folder-jira-no-auth");

  Assert.equal(
    ZenLittleWindow.open.firstCall.args[0].url,
    `${SERVER}/login.jsp`,
  );
  Assert.ok(
    addTrustedTab.calledOnceWith(`${SERVER}/login.jsp`),
    "Should fall back to a tab when no small window opens",
  );

  sandbox.restore();
});
