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
  Assert.ok(instance.fetch.secondCall.args[0].includes("creatorId=me"));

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
