# Models

## Ollama on this computer (default)

HIVE asks `http://127.0.0.1:11434` which models are installed. With "Automatic" it picks one, or you choose one in Settings, also per role. HIVE never downloads a model. Models for embeddings are not offered.

Tested with `qwen3:4b` on Ollama 0.40.25 and an Apple M4 with 24 GB. Other models should work, but were not tested.

HIVE turns the private reasoning of models off, or drops it. It is never shown or stored.

## OpenAI-compatible server

For LM Studio, llama.cpp and similar servers, enter the address in Settings. If the server needs a key, set it before you start HIVE. The key is read from the environment only. It never reaches the browser, the database or the log.

```sh
HIVE_OPENAI_API_KEY=... npm start
```

This connection was tested against a scripted server, not against a real product.

## Servers that are not on this computer

They are off. An address outside this computer is refused until you turn on "Allow remote model servers". Missions then ask for the separate permission to send your text to that server. Such a service may cost money. HIVE cannot see its prices.

## Scripted answers

"None, scripted answers" lets you try every screen without a model. Missions are then marked as simulations.

## Memory

One model slot is right for most laptops. More slots only help when the server can answer several requests at the same time, for example with `OLLAMA_NUM_PARALLEL`, and each one needs more memory. Tests confirmed two calls at the same time with a scripted provider. With a real model only one at a time was tested.

After a call the model stays loaded for two minutes. In low-power mode it leaves memory at once.
