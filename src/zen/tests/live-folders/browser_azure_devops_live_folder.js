/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

ChromeUtils.defineESModuleGetters(this, {
  sinon: "resource://testing-common/Sinon.sys.mjs",
  nsAzureDevOpsLiveFolderProvider:
    "resource:///modules/zen/AzureDevOpsLiveFolder.sys.mjs",
});

const ORG = "https://dev.azure.com/org";

function getProvider(sandbox, filter) {
  const instance = new nsAzureDevOpsLiveFolderProvider({
    id: "test-azure-devops-folder",
    state: { url: ORG, interval: 60, lastFetched: 0, options: { filter } },
    manager: { saveState: sandbox.spy() },
  });
  sandbox.stub(instance, "fetch");
  return instance;
}

function json(data) {
  return { status: 200, text: JSON.stringify(data) };
}

function pullRequest(id, { isDraft = false, vote = 0 } = {}) {
  return {
    pullRequestId: id,
    title: `PR ${id}`,
    isDraft,
    createdBy: { displayName: "Author" },
    reviewers: [{ id: "me", vote }],
    repository: { name: "my repo", project: { name: "project" } },
  };
}

function stubResponses(instance, { mine = [], review = [] }) {
  instance.fetch.callsFake(async url => {
    if (url.includes("connectionData")) {
      return json({ authenticatedUser: { id: "me" } });
    }
    return json({ value: url.includes("creatorId") ? mine : review });
  });
}

add_task(async function test_parse_organization_url() {
  const parse = url =>
    nsAzureDevOpsLiveFolderProvider.parseOrganizationUrl(url);

  Assert.equal(parse("dev.azure.com/org"), ORG);
  Assert.equal(parse(`${ORG}/project/_git/repo/pullrequest/1`), ORG);
  Assert.equal(
    parse("https://org.visualstudio.com/project"),
    "https://org.visualstudio.com"
  );
  Assert.equal(parse("https://dev.azure.com/"), null);
  Assert.equal(parse("https://example.com/org"), null);
  Assert.equal(parse("about:newtab"), null);
  Assert.equal(parse("https://code.visualstudio.com/docs"), null);
  Assert.equal(parse("https://app.vssps.visualstudio.com/"), null);
});

add_task(async function test_filters_and_deduplication() {
  const sandbox = sinon.createSandbox();
  const instance = getProvider(sandbox, "both");
  stubResponses(instance, {
    mine: [pullRequest(1, { isDraft: true }), pullRequest(2)],
    review: [
      pullRequest(2),
      pullRequest(3),
      pullRequest(4, { isDraft: true }),
      pullRequest(5, { vote: 10 }),
      {
        ...pullRequest(6),
        reviewers: [
          { id: "me", vote: 10 },
          { id: "other", vote: 0 },
        ],
      },
    ],
  });

  const items = await instance.fetchItems();

  Assert.deepEqual(
    items.map(item => item.id),
    ["1", "2", "3"]
  );
  Assert.equal(
    items[0].url,
    `${ORG}/project/_git/my%20repo/pullrequest/1`,
    "Should link to the pull request page"
  );
  Assert.equal(items[0].subtitle, "Author · project/my repo");

  sandbox.restore();
});

add_task(async function test_single_filter_runs_one_search() {
  const sandbox = sinon.createSandbox();
  const instance = getProvider(sandbox, "mine");
  stubResponses(instance, { mine: [pullRequest(1)] });

  await instance.fetchItems();

  Assert.equal(instance.fetch.callCount, 2);
  const [connectionUrl] = instance.fetch.firstCall.args;
  Assert.equal(connectionUrl, `${ORG}/_apis/connectionData`);

  const [url, { headers }] = instance.fetch.secondCall.args;
  const params = new URL(url).searchParams;
  Assert.equal(params.get("searchCriteria.creatorId"), "me");
  Assert.equal(params.get("searchCriteria.status"), "active");
  Assert.equal(params.get("$top"), "100");
  Assert.equal(params.get("api-version"), "7.1");
  Assert.equal(headers["X-TFS-FedAuthRedirect"], "Suppress");

  sandbox.restore();
});

add_task(async function test_errors() {
  const sandbox = sinon.createSandbox();
  const instance = getProvider(sandbox, "both");
  const noAuth = "zen-live-folder-azure-devops-no-auth";

  for (const response of [
    { status: 401, text: "" },
    { status: 203, text: "<html></html>" },
    { status: 200, text: "<html></html>" },
    json({
      authenticatedUser: { id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" },
    }),
  ]) {
    instance.fetch.resolves(response);
    Assert.equal(await instance.fetchItems(), noAuth);
  }

  instance.fetch.resolves({ status: 500, text: "" });
  Assert.equal(await instance.fetchItems(), "zen-live-folder-failed-fetch");

  sandbox.restore();
});

add_task(async function test_review_filter_runs_one_search() {
  const sandbox = sinon.createSandbox();
  const instance = getProvider(sandbox, "review");
  stubResponses(instance, {
    review: [pullRequest(1), pullRequest(2, { isDraft: true })],
  });

  const items = await instance.fetchItems();

  Assert.deepEqual(
    items.map(item => item.id),
    ["1"]
  );
  Assert.equal(instance.fetch.callCount, 2);
  Assert.ok(instance.fetch.secondCall.args[0].includes("reviewerId=me"));

  sandbox.restore();
});

add_task(async function test_failed_search_is_not_an_empty_folder() {
  const sandbox = sinon.createSandbox();
  const instance = getProvider(sandbox, "both");

  for (const response of [{ status: 500, text: "" }, json({})]) {
    instance.fetch.callsFake(async url => {
      if (url.includes("connectionData")) {
        return json({ authenticatedUser: { id: "me" } });
      }
      return url.includes("creatorId")
        ? json({ value: [pullRequest(1)] })
        : response;
    });
    Assert.equal(await instance.fetchItems(), "zen-live-folder-failed-fetch");
  }

  instance.fetch.rejects(new Error("network"));
  Assert.equal(await instance.fetchItems(), "zen-live-folder-failed-fetch");

  sandbox.restore();
});

add_task(async function test_filter_option() {
  const sandbox = sinon.createSandbox();
  const instance = getProvider(sandbox, "invalid");
  const refresh = sandbox.stub(instance, "refresh");
  const checked = () =>
    instance.options[0].options.find(option => option.checked).value;
  const trigger = value => {
    const attributes = { "option-key": "filter", "option-value": value };
    instance.onOptionTrigger({ getAttribute: name => attributes[name] });
  };

  Assert.equal(checked(), "both", "Should fall back to both");

  trigger("unknown");
  Assert.ok(refresh.notCalled, "Should ignore unknown values");

  trigger("review");
  Assert.equal(checked(), "review");
  Assert.ok(refresh.calledOnce);
  Assert.ok(instance.manager.saveState.called);

  sandbox.restore();
});
