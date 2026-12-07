// Minimal stand-ins for the Arduino-ESP32 API, enough to build the firmware modules on a computer (test/).
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#define LOW 0
#define HIGH 1
#define OUTPUT 1
#define INPUT 0
#define INPUT_PULLUP 2
typedef void* SemaphoreHandle_t; typedef void* QueueHandle_t; typedef int BaseType_t; typedef uint32_t TickType_t;
#define pdTRUE 1
#define portMAX_DELAY 0xffffffff
#define pdMS_TO_TICKS(x) (x)
inline SemaphoreHandle_t xSemaphoreCreateMutex(){return nullptr;}
inline int xSemaphoreTake(SemaphoreHandle_t, TickType_t){return 1;}
inline int xSemaphoreGive(SemaphoreHandle_t){return 1;}
inline QueueHandle_t xQueueCreate(int, size_t){return nullptr;}
inline BaseType_t xQueueReceive(QueueHandle_t, void*, TickType_t){return 0;}
inline BaseType_t xQueueSend(QueueHandle_t, const void*, TickType_t){return 1;}
inline uint32_t millis(){return 0;} inline void delay(uint32_t){} inline void delayMicroseconds(uint32_t){}
inline void pinMode(uint8_t,uint8_t){} inline void digitalWrite(uint8_t,uint8_t){} inline int digitalRead(uint8_t){return 0;}
inline void tone(uint8_t, unsigned){} inline void noTone(uint8_t){}
#define log_w(...) printf(__VA_ARGS__)
#define log_e(...) printf(__VA_ARGS__)
#define log_i(...) printf(__VA_ARGS__)
