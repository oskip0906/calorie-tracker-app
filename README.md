# Calorie Tracker

[Open Calorie Tracker](https://calorie-tracker-app-oskip.vercel.app/) to log a meal and see your daily calorie total.

## Log your first meal

1. Sign in with Google. If prompted, check your time zone and choose **Continue**.
2. In **Journal**, choose **Add food**.
3. For example, enter **Lentil soup** under **Food**, **1 bowl** under **Portion** and an estimate of **290** under **Calories**.
4. Check the time and choose **Save entry**. Your daily total now includes the soup.

You can set a daily goal and browse past meals a week at a time.

## Optional features

**Agents** · [Connect a chat agent](SETUP.md#connect-a-chat-agent) to draft meals. Check the portion, time and calories before confirming each save. Meal photos stay with your chat provider. To disconnect, open **Agents**, choose **Revoke**, then **Revoke access**.

**Friends** · Choose a username and send a request using your friend’s exact username. **Accepting immediately gives both of you read-only access to each other’s entire meal history**, including earlier meals. Either person can choose **Unfriend** to end access for both. [See what’s shared](FRIENDS.md#what-friends-can-see).

## Run it yourself

- [Try the local demo](SETUP.md#try-the-local-demo) with synthetic data only. Friends is off.
- [Run tests](SETUP.md#test) or [deploy on Vercel](SETUP.md#deploy-on-vercel).
- [Set up a Friends pilot](FRIENDS.md#enable-a-pilot) or [roll it back](FRIENDS.md#rollback).
