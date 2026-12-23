# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

zen-live-folder-options =
    .label = Live Folder Options

zen-live-folder-last-fetched =
    .label = Last fetch: { $time }

zen-live-folder-refresh =
    .label = Refresh

zen-live-folder-github-option-author-self =
    .label = Created by Me

zen-live-folder-github-option-assigned-self =
    .label = Assigned to Me

zen-live-folder-github-option-review-requested =
    .label = My Review Requests

zen-live-folder-github-option-include-drafts =
    .label = Include Draft Pull Requests

zen-live-folder-type-rss =
    .label = RSS Feed

zen-live-folder-option-fetch-interval =
    .label = Fetch Interval

zen-live-folder-fetch-interval-mins =
    .label = { $mins ->
      [one] 1 minute
      *[other] { $mins } minutes
    }

zen-live-folder-fetch-interval-hours =
    .label = { $hours ->
      [one] 1 hour
      *[other] { $hours } hours
    }

zen-live-folder-rss-option-time-range =
    .label = Time Range

zen-live-folder-time-range-hours =
    .label = { $hours ->
      [one] Last hour
      *[other] Last { $hours } hours
    }

zen-live-folder-time-range-all-time =
    .label = All time

zen-live-folder-time-range-days =
    .label = { $days ->
      [one] Last day
      *[other] Last { $days } days
    }

zen-live-folder-rss-option-item-limit =
    .label = Item Limit

zen-live-folder-rss-option-feed-url =
    .label = Feed URL

zen-live-folder-rss-prompt-feed-url = Please enter the feed URL

zen-live-folder-rss-option-item-limit-num =
    .label = { $limit } items

zen-live-folder-failed-fetch =
    .label = Failed to update
    .tooltiptext = Failed to update. Try again.

zen-live-folder-github-no-auth =
    .label = Not signed in to GitHub
    .tooltiptext = Sign back in to GitHub.

zen-live-folder-github-no-filter =
    .label = Filter is not set
    .tooltiptext = No filter set, nothing will be fetched.

zen-live-folder-rss-invalid-url-title = Failed to create the Live Folder
zen-live-folder-rss-invalid-url-description = The feed URL is invalid. Check the address and try again

zen-live-folder-github-option-repo-filter =
    .label = Repositories

zen-live-folder-github-option-repo =
    .label = { $repo }

zen-live-folder-github-pull-requests =
    .label = Pull Requests

zen-live-folder-github-issues =
    .label = Issues

zen-live-folder-github-option-repo-list-note =
    .label = This list is generated based on your currently active pull requests.

zen-live-folder-azure-devops-pull-requests =
    .label = Azure DevOps Pull Requests

zen-live-folder-azure-devops-option-filter =
    .label = Filter

zen-live-folder-azure-devops-filter-mine =
    .label = My Pull Requests

zen-live-folder-azure-devops-filter-review =
    .label = My Review Requests

zen-live-folder-azure-devops-filter-both =
    .label = Both

zen-live-folder-azure-devops-no-auth =
    .label = Not signed in to Azure DevOps
    .tooltiptext = Sign back in to Azure DevOps.

zen-live-folder-azure-devops-prompt-url = Please enter the Azure DevOps organization URL
zen-live-folder-azure-devops-invalid-url-title = Failed to create the Live Folder
zen-live-folder-azure-devops-invalid-url-description = Use a dev.azure.com or visualstudio.com organization URL

zen-live-folders-promotion-title = Live Folder Created!
zen-live-folders-promotion-description = Latest content from your RSS feeds or GitHub pull requests will appear here automatically.
